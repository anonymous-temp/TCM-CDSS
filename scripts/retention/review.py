"""Pair archived exchanges and run both deterministic scans. Output only on the official data disk."""
from collections import Counter
from datetime import datetime, timedelta
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess as sp
import sys
import tempfile

ROOT = Path('/data/tcm-cdss/retention/daily-review')
SCANNERS = {
    'ledger-scan.py': 'b0f7866afba7c16f534ace6b64dc6b6e1fba546c9149d470d861c0f0f01e5beb',
    'classscan.py': 'dedfddf2e067cbfd489a297a0bb201fc6d1d1afcd2db6b9321a83cab82a43e5f',
}
STRUCTURED = re.compile(r'<!-- DIAGNOSIS_JSON_START -->(.*?)<!-- DIAGNOSIS_JSON_END -->', re.S)
FINAL = '<<<CDSS_STREAM_FINAL>>>'


def payload(raw):
    if isinstance(raw, dict):
        return raw
    try:
        obj = json.loads(raw)
        return obj if isinstance(obj, dict) else {}
    except (ValueError, TypeError):
        return {}


def text_of(body):
    text = ''
    for row in str(body or '').splitlines():
        part = payload(row).get('content')
        if not isinstance(part, str) or part == '[END]':
            continue
        if part.startswith(FINAL):
            text = part[len(FINAL):]
        else:
            text += part
    return text


def request_files(root, host, day):
    if (root / 'history-verified').is_file():
        prefix = 'official-' if host == 'official' else ''
        yield root / 'archive' / 'runlogs' / 'customer-cases' / (prefix + 'requests-' + day + '.ndjson.gz')
    yield root / 'live' / host / 'requests' / (day + '.ndjson.gz')


def pairs(root, host, day, stats):
    # Host is part of the join key. Responses just after midnight belong to their request day.
    following = (datetime.strptime(day, '%Y%m%d') + timedelta(days=1)).strftime('%Y%m%d')
    req, resp = {}, {}
    for when in [day, following]:
        for path in request_files(root, host, when):
            if not path.exists():
                continue
            with gzip.open(path, 'rb') as lines:
                for line in lines:
                    row = json.loads(line)
                    ex = row.get('exchangeId')
                    if not ex:
                        if when == day:
                            stats['without_exchange_id'] += 1
                        continue
                    if row.get('kind') == 'response':
                        if when == day or ex in req:
                            resp[ex] = row
                    elif when == day:
                        req[ex] = row
    stats['requests'] = len(req)
    stats['paired'] = len(req.keys() & resp.keys())
    stats['unpaired'] = len(req.keys() - resp.keys())
    for ex in sorted(req, key=lambda k: req[k].get('ts', '')):
        request = req[ex]
        stage = request.get('route', '').rsplit('/', 1)[-1]
        if stage not in ('diagnose', 'prescribe', 'assess', 'red-flags') or ex not in resp:
            continue
        response = resp[ex]
        if request.get('route') != response.get('route') or request.get('customerIdHeader') != response.get('customerIdHeader'):
            stats['mismatched'] += 1
            continue
        if request.get('truncated') or response.get('truncated') or response.get('aborted'):
            stats['incomplete'] += 1
            continue
        data = payload(request.get('body'))
        state = data.get('caseState') or data
        if not isinstance(state, dict) or not state:
            stats['missing_input'] += 1
            continue
        tenant = request.get('customerIdHeader') or state.get('customerId')
        his = state.get('hisRecord') or {}
        ident = (his.get('caseId') if isinstance(his, dict) else None) or state.get('id') or ex
        fields = [state.get(k) for k in ('patient', 'chiefComplaint', 'symptoms', 'tongue', 'pulse')]
        key = json.dumps([host, tenant, ident, fields], sort_keys=True, ensure_ascii=False)
        yield hashlib.sha256(key.encode()).hexdigest(), state, tenant, stage, response


def write_chains(root, host, day, folder, stats):
    chains = {}
    for key, state, tenant, stage, resp in pairs(root, host, day, stats):
        item = chains.setdefault(key, {'input': state, 'customerIdHeader': tenant, 'key': key, 'run': 1})
        if stage == 'red-flags':
            item['redFlags'] = payload(resp.get('body'))
            continue
        text = text_of(resp.get('body'))
        matches = STRUCTURED.findall(text)
        structured = payload(matches[-1]) if matches else {}
        if not structured and stage in ('diagnose', 'prescribe'):
            stats['no_structure_' + stage] += 1
        if not text:
            stats['no_text'] += 1
            continue
        # Keep explicit limited results. A later non-dose page must not turn into an earlier full page.
        item[stage] = {'content': text, 'structured': structured, 'status': resp.get('status')}
        item['input'] = state
    for key, item in chains.items():
        if 'diagnose' not in item and 'prescribe' not in item:
            continue
        (folder / (key + '.r1.json')).write_text(json.dumps(item, ensure_ascii=False))
        stats['chains'] += 1
        if item.get('diagnose', {}).get('structured'):
            stats['diagnoses'] += 1


def scan(root, out, counts):
    reports = []
    for scanner, expected in SCANNERS.items():
        script = root / 'bin' / scanner
        if hashlib.sha256(script.read_bytes()).hexdigest() != expected:
            raise RuntimeError('scanner checksum mismatch')
        call = [sys.executable, '-I', str(script), str(out)]
        proc = sp.run(call, capture_output=True, text=True, timeout=600, check=True)
        pattern, field = ((r'(?m)^cases (\d+)$', 'chains') if scanner == 'ledger-scan.py'
                          else (r'共 (\d+) 份', 'diagnoses'))
        m = re.search(pattern, proc.stdout)
        if not m or int(m.group(1)) != counts[field]:
            raise RuntimeError('scanner coverage mismatch')
        reports.append('## ' + scanner + '\n\n```\n' + proc.stdout.strip() + '\n```\n')
    return reports


def review(root, day):
    if not re.fullmatch('[0-9]{8}', day):
        raise ValueError('invalid day')
    parent = root / 'review' / day
    parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=parent) as work:
        tmp = Path(work)
        summary = {}
        # The old host only has days up to its retirement; a day without its data is not an empty report.
        hosts = [h for h in ['official', 'old'] if h == 'official' or any(p.exists() for p in request_files(root, h, day))]
        for host in hosts:
            folder = tmp / host
            out = folder / 'out'
            out.mkdir(parents=True)
            counts = Counter()
            write_chains(root, host, day, out, counts)
            reports = scan(root, out, counts)
            summary[host] = dict(counts)
            report = [f'# 每日调用复查 {day} · {host}', '', '统计按北京时间归档。扫描命中供复核，缺失及中断单列。',
                      json.dumps(dict(counts), ensure_ascii=False), '', *reports]
            (folder / 'report.md').write_text('\n'.join(report))
        (tmp / 'counts.json').write_text(json.dumps(summary, sort_keys=True))
        # Publish only complete runs. The previous successful set stays available on a failed retry.
        version = parent / ('run-' + datetime.now().strftime('%Y%m%d-%H%M%S-%f'))
        tmp.rename(version)
        current = parent / 'current'
        previous = current.readlink() if current.is_symlink() else None
        link = parent / ('.publish-' + version.name)
        link.symlink_to(version.name)
        link.replace(current)
        if previous and re.fullmatch(r'run-[0-9-]+', str(previous)) and (parent / previous).is_dir():
            shutil.rmtree(parent / previous)
    print('review day', day, 'chains', *[s.get('chains', 0) for s in summary.values()])


if __name__ == '__main__':
    os.umask(0o077)
    if Path(__file__).resolve().parent != ROOT / 'bin' or ROOT.stat().st_mode & 0o077:
        raise SystemExit('protected daily-review directory required')
    review(ROOT, *sys.argv[1:])
