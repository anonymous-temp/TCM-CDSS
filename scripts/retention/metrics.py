"""Daily aggregate table for the official host: volume, waits, red flags, syndrome specificity, doses, model health.

Counts and percentiles only. Never write record text, case ids or clinic ids to the output.
Usage on the host: python3 -I bin/metrics.py YYYYMMDD [YYYYMMDD ...]   (no day = rebuild the table only)
"""
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import gzip
import importlib.util
import json
from pathlib import Path
import re
import sys

BJ = timezone(timedelta(hours=8))
STAGES = ('question', 'red-flags', 'diagnose', 'prescribe', 'assess')
SKIP_ANSWER = '本次未能确认'
LIMITED_SYNDROME = '症状级工作判断'
SELF_DEVISED = re.compile('自拟|本例辨证组方')
POLICY = Path('/data/tcm-cdss/current/src/data/tcm-syndrome-name-policy.source.json')
CONTAINER_LOGS = Path('/data/tcm-cdss/retention/container-logs')
LOG_HEAD = re.compile(r'^(\S+Z) \[tcm-cdss[:a-z-]*\] (.+)$')
LOG_FIELD = re.compile(r"^\S+Z\s+(task|model|outcome|durationMs|result|reason|stage|mode|kind|source): '?([^',]*)'?,?$")
INLINE_FIELD = re.compile(r"(kind|source|reason|durationMs|result): '?([^',}\s]+)'?")
INLINE_EVENTS = ('evidence_fetch', 'clinical_read')  # short objects are printed on one line
INVENTORY_STATES = ('loaded', 'absent', 'timeout')
EVIDENCE_KINDS = {'guide': '指南', 'literature': '文献', 'instruction': '说明书'}


def sibling(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).resolve().parent / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


review = sibling('review')


def quantile(values, share):
    values = sorted(values)
    return round(values[min(len(values) - 1, int(len(values) * share))], 1) if values else None


def spread(values):
    return [round(sum(values) / len(values), 1), quantile(values, .5), quantile(values, .9)] if values else None


def percent(part, whole):
    return round(100 * part / whole, 1) if whole else None


def neutral_names(path=POLICY):
    try:
        policy = json.loads(path.read_text(encoding='utf-8'))
        return frozenset(policy['neutralNames']) | frozenset(policy['categoryNames'])
    except (OSError, ValueError, KeyError):
        return None


def exchanges(root, day):
    following = (datetime.strptime(day, '%Y%m%d') + timedelta(days=1)).strftime('%Y%m%d')
    req, resp = {}, {}
    for when in (day, following):
        for path in review.request_files(root, 'official', when):
            if not path.exists():
                continue
            with gzip.open(path, 'rb') as lines:
                for line in lines:
                    row = json.loads(line)
                    ex = row.get('exchangeId')
                    if not ex:
                        continue
                    if row.get('kind') == 'response':
                        resp[ex] = row
                    elif when == day:
                        req[ex] = row
    return req, resp


def structured(response):
    found = review.STRUCTURED.findall(review.text_of(response.get('body')))
    return review.payload(found[-1]) if found else {}


def follow_up(state):
    turns = [m for m in state.get('conversation') or [] if isinstance(m, dict)] if isinstance(state.get('conversation'), list) else []
    skipped = any(SKIP_ANSWER in str(m.get('content', '')) for m in turns)
    answered = any(m.get('role') == 'user' and i and turns[i - 1].get('role') == 'assistant' for i, m in enumerate(turns))
    return '跳过' if skipped else '作答' if answered else '未出题'


def day_metrics(root, day, neutral):
    req, resp = exchanges(root, day)
    out = {'day': day}
    cases, clinics, status, by_case, self_test = set(), set(), Counter(), defaultdict(list), 0
    for ex, row in req.items():
        body = review.payload(row.get('body'))
        state = body.get('caseState') if isinstance(body.get('caseState'), dict) else body
        case = str(state.get('id') or '')
        if not re.fullmatch(r'\d{12,22}', case):  # our own probes use named case ids
            self_test += 1
            continue
        key = (row.get('customerIdHeader') or state.get('customerId'), case)
        cases.add(key)
        clinics.add(key[0])
        answer = resp.get(ex, {})
        if answer.get('aborted'):
            status['中断'] += 1
        elif answer.get('status') != 200:
            status[str(answer.get('status') or '无响应')] += 1
        by_case[key].append((row.get('ts', ''), row.get('route', '').rsplit('/', 1)[-1], state, answer))
    out['traffic'] = {'cases': len(cases), 'clinics': len(clinics), 'requests': sum(map(len, by_case.values())),
                      'selfTest': self_test, 'notOk': dict(status)}
    waits, stage_ms, ready, gate, dx, rx = defaultdict(list), defaultdict(list), Counter(), Counter(), Counter(), Counter()
    paths, reruns = Counter(), 0
    for events in by_case.values():
        runs = []
        for ts, stage, state, answer in sorted(events, key=lambda e: e[0]):
            if stage == 'question' or not runs:
                runs.append({})
            runs[-1].setdefault(stage, (state, answer))
        reruns += sum('question' in run for run in runs[1:])
        for run in runs:
            for stage in STAGES:
                if stage not in run:
                    continue
                state, answer = run[stage]
                ms = (answer.get('ms') or 0) / 1000
                if answer.get('status') != 200 or answer.get('aborted'):
                    continue
                stage_ms[stage].append(ms)
                if stage in ('diagnose', 'prescribe'):
                    ready[stage, bool(answer.get('stageResult'))] += 1
                if stage == 'red-flags':
                    safety = review.payload(answer.get('body')).get('safetyGate') or {}
                    gate[str(safety.get('status'))] += 1
                    gate['筛查未完成'] += 'semantic_screen_unavailable' in (safety.get('missingItemCodes') or [])
                elif stage == 'diagnose':
                    count_diagnosis(dx, structured(answer), neutral)
                elif stage == 'prescribe':
                    count_prescription(rx, structured(answer))
            if not all(stage in run for stage in ('question', 'diagnose', 'prescribe')):
                paths['未走完'] += 1
                continue
            path = follow_up(run['prescribe'][0])
            paths[path] += 1
            wait = sum((run[s][1].get('ms') or 0) / 1000 for s in STAGES if s in run)
            waits['全部'].append(wait)
            waits[path].append(wait)
    out['paths'] = dict(paths, 重跑=reruns)
    out['waitSeconds'] = {k: spread(v) for k, v in waits.items()}
    out['stageSeconds'] = {s: [quantile(stage_ms[s], .5), quantile(stage_ms[s], .9)] for s in STAGES if stage_ms[s]}
    out['readyPercent'] = {s: percent(ready[s, True], ready[s, True] + ready[s, False]) for s in ('diagnose', 'prescribe')}
    out['gate'] = dict(gate)
    out['diagnosis'] = dict(dx)
    out['prescription'] = dict(rx)
    out['model'] = log_metrics(day)
    return out


def count_diagnosis(dx, data, neutral):
    dx['n'] += 1
    overview, axis = data.get('overview') or {}, (data.get('pathogenesis') or {}).get('natureDifferentiation') or {}
    if not data or overview.get('primarySyndrome') == LIMITED_SYNDROME:
        dx['占位'] += 1
        return
    dx['中性证名'] += neutral is not None and overview.get('primarySyndrome') in neutral
    dx['病性栏空'] += not axis.get('items')
    dx['已锁成方'] += bool(overview.get('recommendedFormulaNames'))
    western = ((data.get('westernDiagnosis') or {}).get('primary') or {}).get('name') or ''
    dx['西医待查'] += '待查' in western


def count_prescription(rx, data):
    rx['n'] += 1
    formula = data.get('formula') or {}
    candidate = (formula.get('candidates') or [{}])[0] or {}
    herbs = candidate.get('herbs') or []
    if not herbs:
        rx['无剂量页'] += 1
        return
    rx['自拟方'] += bool(SELF_DEVISED.search(candidate.get('name') or ''))
    rx['药味合计'] += len(herbs)
    rows = formula.get('modifications') or []
    rx['加减为零'] += not rows
    rx['加减两条以上'] += len(rows) >= 2


def log_metrics(day, folder=CONTAINER_LOGS):
    """Model calls and fallbacks of that Beijing day from the kept container logs (timestamps are UTC)."""
    start = datetime.strptime(day, '%Y%m%d').replace(tzinfo=BJ).astimezone(timezone.utc)
    low, high = (t.strftime('%Y-%m-%dT%H:%M:%S') for t in (start, start + timedelta(days=1)))
    calls, failed, duration, events = Counter(), Counter(), defaultdict(list), Counter()
    evidence, evidence_failed, evidence_seconds = Counter(), Counter(), defaultdict(list)
    inventory, inventory_seconds = Counter(), defaultdict(list)
    seen = set()
    for path in sorted(folder.glob('logs-*.log.gz')) if folder.is_dir() else []:
        current = None
        with gzip.open(path, 'rt', errors='replace') as lines:
            for line in lines:
                if not low <= line[:19] < high:
                    current = None
                    continue
                head = LOG_HEAD.match(line)
                if head:
                    current = {'name': head[2].rstrip(' {').split(' {')[0].strip(), 'at': head[1]}
                    if line.rstrip().endswith('{'):
                        continue
                    if current['name'] in INLINE_EVENTS:
                        current.update(INLINE_FIELD.findall(head[2]))
                elif current is not None and (field := LOG_FIELD.match(line)):
                    current[field[1]] = field[2]
                    continue
                elif current is None or not line.rstrip().endswith('Z }'):
                    continue
                mark = (current['at'], current['name'], current.get('task'))
                if mark not in seen:
                    seen.add(mark)
                    if current['name'].endswith('model_task'):
                        model = current.get('model', '?')
                        calls[model] += 1
                        failed[model] += current.get('outcome') != 'ok'
                        duration[model].append(float(current.get('durationMs') or 0) / 1000)
                    elif current['name'] == 'evidence_fetch':
                        # cached answers say nothing about the outside service; a query skipped while it is down is a failed one
                        if current.get('source') in ('network', 'skipped'):
                            kind = EVIDENCE_KINDS.get(current.get('kind'), current.get('kind', '?'))
                            evidence[kind] += 1
                            evidence_failed[kind] += current.get('reason') not in ('ok', 'no_hits')
                            if current['source'] == 'network':
                                evidence_seconds[kind].append(float(current.get('durationMs') or 0) / 1000)
                    elif current['name'] == 'clinical_read':  # clinic drug list: found, none, or gave up waiting
                        state = current.get('result', '?')
                        inventory[state] += 1
                        inventory_seconds[state].append(float(current.get('durationMs') or 0) / 1000)
                    else:
                        events[current['name']] += 1
                current = None
    named = {
        '严格兜底': 'structured_strict_fallback', '修复轮': 'structured_repair_round', '保底去药': 'm04_salvage',
        '有限辨证': 'M03 finalized as limited result', '开方无剂量续页': 'M04 delivery continuity',
        '中医半重抽': 'm03_tcm_half_redraw', '方向漂移': 'formula_direction_drift', '阶段流失败': 'stage stream failed',
    }
    return {'calls': {m: [n, failed[m], quantile(duration[m], .5)] for m, n in calls.most_common()},
            'events': {label: events[key] for label, key in named.items()},
            'evidence': {k: [n, evidence_failed[k], quantile(evidence_seconds[k], .5)] for k, n in evidence.most_common()},
            'inventory': {k: [n, quantile(inventory_seconds[k], .5)] for k, n in inventory.most_common()}}


def cell(value, suffix=''):
    return '－' if value is None else f'{value}{suffix}'


def table(records):
    head = ['日期', '病例/诊所', '请求', '非200/中断', '跳过/未出题/作答/未走完', '重跑', '等待 均值/中位/P90', '追问 中位/P90',
            '辨证 中位/P90', '开方 中位/P90', '现成率 辨证/开方', '红旗', '需补充', '筛查未完成', '辨证占位', '中性证名',
            '病性栏空', '无剂量页', '自拟方', '平均味数', '加减为零/两条以上', '严格兜底/修复轮/保底', '模型失败率', '外部检索失败率 指南/文献/说明书', '库存读取 有/无/超时']
    lines = ['# 每日口径表', '', '只统计甲方病例号（数字号），自测请求不计；比例以当日该阶段返回 200 的次数为分母。', '',
             '| ' + ' | '.join(head) + ' |', '|' + ' --- |' * len(head)]
    for r in sorted(records, key=lambda r: r['day'], reverse=True):
        t, p, g, d, x = r['traffic'], r['paths'], r['gate'], r['diagnosis'], r['prescription']
        stage = lambda s: '/'.join(map(cell, r['stageSeconds'].get(s) or [None, None]))
        total = sum(v for k, v in g.items() if k != '筛查未完成')
        calls = r['model']['calls'].values()
        event = r['model']['events']
        row = [r['day'], f"{t['cases']}/{t['clinics']}", t['requests'], sum(t['notOk'].values()),
               '/'.join(str(p.get(k, 0)) for k in ('跳过', '未出题', '作答', '未走完')), p.get('重跑', 0),
               '/'.join(map(cell, r['waitSeconds'].get('全部') or [None] * 3)), stage('question'), stage('diagnose'), stage('prescribe'),
               '/'.join(cell(r['readyPercent'].get(s), '%') for s in ('diagnose', 'prescribe')),
               cell(percent(g.get('red_flag', 0), total), '%'), cell(percent(g.get('needs_information', 0), total), '%'), g.get('筛查未完成', 0),
               d.get('占位', 0), cell(percent(d.get('中性证名', 0), d.get('n', 0)), '%'), cell(percent(d.get('病性栏空', 0), d.get('n', 0)), '%'),
               x.get('无剂量页', 0), cell(percent(x.get('自拟方', 0), x.get('n', 0)), '%'),
               cell(round(x.get('药味合计', 0) / x['n'], 1) if x.get('n') else None), '/'.join(cell(percent(x.get(k, 0), x.get('n', 0)), '%') for k in ('加减为零', '加减两条以上')),
               f"{event.get('严格兜底', 0)}/{event.get('修复轮', 0)}/{event.get('保底去药', 0)}",
               cell(percent(sum(c[1] for c in calls), sum(c[0] for c in calls)), '%'),
               '/'.join(cell(percent(*(r['model'].get('evidence', {}).get(k) or [0, 0])[1::-1]), '%') for k in EVIDENCE_KINDS.values()),
               '/'.join(cell((r['model']['inventory'].get(k) or [0])[0] if r['model'].get('inventory') else None) for k in INVENTORY_STATES)]
        lines.append('| ' + ' | '.join(map(str, row)) + ' |')
    return '\n'.join(lines) + '\n'


def write(root, days):
    folder = root / 'metrics'
    folder.mkdir(parents=True, exist_ok=True)
    neutral = neutral_names()
    for day in days:
        if not re.fullmatch('[0-9]{8}', day):
            raise ValueError('invalid day')
        target = folder / (day + '.json')
        temp = target.with_suffix('.next')
        temp.write_text(json.dumps(day_metrics(root, day, neutral), ensure_ascii=False, sort_keys=True))
        temp.replace(target)
    records = [json.loads(p.read_text()) for p in sorted(folder.glob('????????.json'))]
    temp = folder / 'table.next'
    temp.write_text(table(records))
    temp.replace(folder / 'table.md')
    print('metrics', len(days), 'day(s) written,', len(records), 'in table')


if __name__ == '__main__':
    if review.ROOT.stat().st_mode & 0o077 or Path(__file__).resolve().parent != review.ROOT / 'bin':
        raise SystemExit('protected daily-review directory required')
    write(review.ROOT, sys.argv[1:])
