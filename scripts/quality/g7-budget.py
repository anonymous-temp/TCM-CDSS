#!/usr/bin/env python3
"""G7 模型开销。--strict 用单并发冷启动数据验收，不拿回放或缺失值当作零。"""
import argparse
import json
import math
import statistics
import re
import runpy
from collections import Counter, defaultdict
from pathlib import Path

terms = runpy.run_path(str(Path(__file__).with_name("cold-terms.py")))

# 按冻结的七组原始运行记录核对。不得从缺失响应、回执或自报的 none 推断协议。
PROTOCOLS = {
    "e1029": (34, "none"), "real-official-20261208-12": (164, "none"),
    "c10": (10, "skip"), "d100-customer-shape": (100, "skip"), "e1105": (17, "skip"),
    "e1026": (11, "skip"), "set-eval": (90, "skip"),
}
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("dirs", nargs="+", type=Path)
parser.add_argument("--json", type=Path)
parser.add_argument("--strict", action="store_true")
parser.add_argument("--fixed-set", choices=PROTOCOLS, help="核验冻结组的目录、例数及原始追问策略")
args = parser.parse_args()

# 只用于成本定位。任务可由别的阶段预取。只输出固定分类名，未识别的任务也全额记账。
MODIFICATION_PREFIX = "你是中医主治医师。证型、治法、方药已定，现在"
MODIFICATION_HEADS = {
    "modification_author": MODIFICATION_PREFIX + "为这位患者写随证加减：",
    "modification_top_up": MODIFICATION_PREFIX + "为本例补写随证加减。",
    "modification_standby": MODIFICATION_PREFIX + "写备用的随证加减。",
}
TASK_PREFIXES = {
    "safety_extract": ("你是门诊安全分诊和就诊目标分层的",),
    "safety_discriminator": ("你是门诊病历的判别项核对器",),
    "retrieval": ("你在同一次回答里完成下面 ", "你是中医术语检索助手", "你是中医教材目录检索器", "你是中医经方方证检索器",
                  "你是中医检索候选闭集重排器", "你判断中文中医病历里的分句"),
    "lineage_verification": ("逐条核对所选流派的原著条目与本例",),
    "question_check": ("你是追问题与病历的重复核对器", "你是追问题题干的核对器",
                       "你是病历核对器，不负责诊断，也不判断病情轻重。"),
    "diagnosis_revision": ("你是中医CDSS辨病辨证结果的修订器",),
    "terminology": ("你只执行闭集术语等价映射",),
    "medication_plan": ("你是门诊用药候选规划器",),
    "caution_check": ("你是中医师，只核对教材【使用注意】",),
    "modification": (MODIFICATION_PREFIX,),
    "modification_check": ("你是中医主治医师。下面这条随证加减", "你是审方的中医主治医师。下面这条随证加减", "你是中医主治医师，逐行核对随证加减"),
    "polarity": ("你判断中文病历分句是否在【否认或",),
    "retrieval_check": ("你是中医病历症状对应核对器",),
    "modification_recheck": ("你是中医主治医师。审方医生认为下面这条随证加减", "你是中医主治医师。有人认为下面这条随证加减"),
    "prescription_revision": ("你在修一份中药候选处方里自相矛盾",),
    "home_acupoint": ("你是中医针灸科主治医师，为本例患者",),
    "followup": ("你是中医门诊随访方案的撰写者",),
}
MAIN_PREFIXES = ("你是中医 CDSS AI Agent", "你是中医CDSS的辨病辨证模块", "你是门诊 CDSS 的西医诊断", "你为医生写一份候选处方")

def task_kind(prompt):
    # 索引首行带流派名、分片及资料版本，只按固定首行结构分类。
    if prompt.startswith("以下是") and "原著的方证索引" in prompt.partition("\n")[0][:50]:
        return "lineage_index"
    if prompt.startswith(MAIN_PREFIXES):
        return "main"
    return next((name for name, prefixes in TASK_PREFIXES.items() if prompt.startswith(prefixes)), "other")

def task_detail(kind, prompt):
    # 三种生成共用开头，专写和补位的正文也提到备用。只按回执 sys 的首部区分。
    if kind != "modification":
        return kind
    return next((name for name, head in MODIFICATION_HEADS.items() if prompt.startswith(head)),
                "modification_unknown")

def empty_cost():
    return {"network_calls": 0, "network_prompt_tokens": 0, "missing_usage": 0}

def stats(values):
    if not values:
        return {"n": 0}
    v = sorted(values)
    return {"n": len(v), "p50": statistics.median(v), "p90": v[round(.9*(len(v)-1))],
            "mean": round(statistics.mean(v), 1), "max": v[-1]}

WINDOWS = "case-windows-v2"


def response_work(routes, outputs, trace_cpu, usable):
    """定位开销，原有的验收门槛仍按整例 CPU 计算。"""
    # 每阶段取最早的响应头。无调用的阶段以及阶段间工作全额保留。
    # 后台预取可能跨阶段，因而这个观测窗口不能单独用作后处理的通过证明。
    after = []
    by_stage = defaultdict(list)
    for key, m in outputs.items():
        if not usable or m.get("cpuBoundary") not in ("response-headers-v1", WINDOWS):
            continue
        full = m["stageCpuMs"]
        observations = trace_cpu.get(key, {})
        if not observations or not set(observations).issubset(routes):
            continue
        if any(type(us) is not int or not 0 <= us <= round(full[route]*1000)
               for route,values in observations.items() for us in values):
            continue
        first = {route:min(observations.get(route,[0])) for route in routes}
        for route, stage in routes.items():
            by_stage[stage].append(round(full[route]-first[route]/1000, 3))
        after.append(round(m["processCpuMs"] - sum(first.values())/1000, 3))
    return {"observed":len(after), "unavailable":len(outputs)-len(after),
            "process_ms":stats(after), "by_stage":{k:stats(v) for k,v in by_stage.items()}}


def cpu_partition(routes, measurement, calls):
    """复算整例时间线。请求窗口与排空窗口互斥，异步调用只作分界标记，不另加耗时。"""
    def require(condition, reason):
        if not condition:
            raise ValueError(reason)

    def us(value):
        return type(value) is int and 0 <= value <= 2**53 - 1

    def matches(ms, value):
        return type(ms) in (int, float) and ms == value / 1000

    timeline = measurement.get("cpuTimeline")
    require(measurement.get("cpuBoundary") == WINDOWS and isinstance(timeline, dict), "version")
    total, start, end = (timeline.get(k) for k in ("totalUs", "flushStartUs", "flushEndUs"))
    require(all(map(us, (start, end, total))) and start <= end <= total
            and matches(measurement.get("processCpuMs"), total), "chain")
    stages, periods = measurement.get("stageCpuMs"), timeline.get("windows")
    require(isinstance(stages, dict) and set(stages) == set(routes) and isinstance(periods, list)
            and len(periods) == len(routes), "routes")
    windows = {}
    previous = 0
    for route, window in zip(routes, periods):
        require(isinstance(window, dict) and window.get("stage") == route, "order")
        a, b = window.get("startUs"), window.get("endUs")
        require(us(a) and us(b) and previous <= a <= b <= start and matches(stages[route], b-a), "window")
        windows[route] = a, b
        previous = b

    # 顺序按发出而非完成。已结束阶段的预取可晚于下一阶段启动，也可在排空时补发。
    manifest = measurement.get("traceRequests")
    require(isinstance(manifest, list) and us(timeline.get("requestCount"))
            and len(manifest) == len(calls) == timeline["requestCount"], "manifest")
    seen, errors, crossing = set(), set(), set()
    heads = defaultdict(list)
    previous = 0
    for item in manifest:
        require(isinstance(item, dict) and isinstance(item.get("id"), str), "manifest")
        rid = item["id"]
        require(rid in calls and rid not in seen, "manifest")
        seen.add(rid)
        row = calls[rid]
        route = item.get("stage")
        require(isinstance(route, str) and route in windows and route == row.get("stage")
                and row.get("processSession") == measurement.get("processSession"), "binding")
        a, b = windows[route]
        point = row.get("caseCpu")
        require(isinstance(point, dict) and point.get("id") == rid
                and us(point.get("requestStartUs")) and point["requestStartUs"] == a, "binding")
        sent, saved = point.get("dispatchUs"), point.get("receiptUs")
        require(us(sent) and us(saved) and max(a, previous) <= sent <= saved <= end, "receipt")
        previous = sent
        if saved > b:
            crossing.add(route)
        status = row.get("status")
        require(type(status) is int and (status == 0 or 100 <= status <= 599)
                and type(row.get("replay", False)) is bool and type(row.get("failed", False)) is bool, "status")
        if row.get("replay") or row.get("failed") or status != 200:
            errors.add(route)
        if row.get("replay") or status == 0:
            require("headersUs" not in point and "stageCpuToHeadersUs" not in row
                    and (row.get("failed") if status == 0 else status == 200), "unexpected_headers")
        else:
            h, delta = point.get("headersUs"), row.get("stageCpuToHeadersUs")
            require(us(h) and us(delta) and sent <= h <= saved and a + delta == h, "headers")
            heads[route].append(h)

    # 间隙包含首请求前、请求间以及最后一段解析。跨窗后不再按响应头拆后续阶段，
    # 因为旧任务的解析或后代可能与新请求交叠。兜底、失败、零外调始终保留整段。
    parts = Counter(before_headers=0, after_headers=0, unsplit=0,
                    outside_requests=start-sum(b-a for a, b in windows.values()),
                    trace_flush=end-start, after_flush=total-end)
    details = {}
    overlapping = False
    for route, (a, b) in windows.items():
        overlapping |= route in crossing
        if overlapping or route in errors or not heads[route]:
            cause = "cross_window" if overlapping else "unsuccessful" if route in errors else "no_call"
            details[routes[route]] = Counter(unsplit_us=b-a, **{cause: 1})
            parts["unsplit"] += b-a
        else:
            first = min(heads[route])
            details[routes[route]] = Counter(before_headers_us=first-a, after_headers_us=b-first)
            parts.update(before_headers=first-a, after_headers=b-first)
    require(min(parts.values()) >= 0 and sum(parts.values()) == total, "conservation")
    return parts, details


def cpu_envelope(routes, outputs, receipts, invalid_cases):
    totals, invalid = Counter(), Counter()
    by_stage = defaultdict(Counter)
    observed = legacy = 0
    for key, m in outputs.items():
        calls = receipts[key]
        if (m.get("cpuBoundary") != WINDOWS and "cpuTimeline" not in m
                and not any("caseCpu" in row for row in calls.values())):
            legacy += 1
            continue
        try:
            parts, detail = cpu_partition(routes, m, calls)
        except ValueError as exc:
            invalid_cases.add(key)
            invalid[str(exc)] += 1
            continue
        observed += 1
        totals.update(parts)
        for stage, window in detail.items():
            by_stage[stage].update(window)
    # 汇总只写固定键和数字。不能从不完整的样本或进程分账推断某个函数的 CPU。
    return {"status": "invalid" if invalid else "no_evidence" if not observed else "partial" if legacy else "observed",
            "observed": observed, "unavailable": len(outputs)-observed, "legacy": legacy,
            "invalid": sum(invalid.values()), "reasons": dict(invalid), "sums_us": dict(totals),
            "by_stage": dict(by_stage)}


def budget(root):
    outputs = {}
    requested, captured = {}, {}
    invalid_manifest = 0
    sessions = set()
    session_errors = 0
    term_errors = term_receipt_errors = term_hits = term_hits_cases = 0
    routes = {"question":"question", "red-flags":"redFlags", "diagnose":"diagnose", "prescribe":"prescribe", "assess":"assess"}
    protocol_errors = 0
    invalid_cpu_cases = set()
    expected, followup = PROTOCOLS.get(args.fixed_set, (None, None))
    if followup == "none":
        del routes["question"]
    if args.fixed_set:
        if root.name != args.fixed_set or root.resolve().name != args.fixed_set:
            protocol_errors += 1
    task_cost, detail_cost = defaultdict(empty_cost), defaultdict(empty_cost)
    main_cost = defaultdict(empty_cost)
    main_sums, main_missing = defaultdict(Counter), defaultdict(set)
    trace_cpu = defaultdict(lambda: defaultdict(list))
    cpu_receipts = defaultdict(dict)
    stage_cpu, stage_calls, stage_tokens = defaultdict(list), defaultdict(Counter), defaultdict(Counter)
    incomplete = 0
    stages = defaultdict(list)
    main_cases = defaultdict(set)
    reused, replayed, failed_calls = 0, 0, 0
    calls, tokens, main = Counter(), Counter(), defaultdict(list)
    usage_missing = 0
    missing_by_reason = Counter()
    for file in root.glob("*.r1.json"):
        d = json.loads(file.read_text())
        key = d["key"]
        if key in outputs or file.name != f"{key}.r1.json" or type(d.get("run")) is not int or d["run"] != 1:
            raise ValueError("duplicate or mismatched case")
        outputs[key] = d.get("measurement", {})
        session = outputs[key].get("processSession")
        term_errors += not terms["terms_evidence"](d)
        restored = terms["restored_terms"](d)
        term_hits += max(0, restored)
        term_hits_cases += restored > 0
        if not isinstance(session,str) or not re.fullmatch("[a-f0-9]{32}",session) or session in sessions:
            session_errors += 1
        else:
            sessions.add(session)
        if args.fixed_set and d.get("followup") != followup:
            protocol_errors += 1
        if followup == "none":
            if "question" in d or "question" in (outputs[key].get("stageCpuMs") or {}):
                protocol_errors += 1
        elif d.get("followup") == "none":
            protocol_errors += 1
        manifest = outputs[key].get("traceRequests")
        if not isinstance(manifest, list) or not manifest:
            invalid_manifest += 1
        else:
            for item in manifest:
                if (not isinstance(item, dict) or not isinstance(item.get("id"), str)
                        or not item["id"] or item["id"] in requested or item.get("stage") not in routes):
                    invalid_manifest += 1
                    continue
                requested[item["id"]] = (key, item["stage"])
        # 驱动在串行 post() 外层计整例，在内层计各阶段。后者不含请求间的本地工作，
        # 总和可以偏低，绝不能高于整例。process.cpuUsage 按微秒取数，仅容许浮点舍入。
        per_stage = outputs[key].get("stageCpuMs")
        total = outputs[key].get("processCpuMs")
        if not isinstance(per_stage, dict):
            per_stage = {}
        if (set(per_stage) != set(routes) or type(total) not in (int,float)
                or not math.isfinite(total) or total < 0
                or any(type(n) not in (int,float) or not math.isfinite(n) or n < 0 for n in per_stage.values())
                or math.fsum(per_stage.values()) > total + 1e-7):
            invalid_cpu_cases.add(key)
        for route, stage in routes.items():
            duration = per_stage.get(route)
            if type(duration) in (int,float) and math.isfinite(duration) and duration >= 0:
                stage_cpu[stage].append(duration)
            response = d.get(stage) or {}
            if response.get("errors") or (stage in ("diagnose","prescribe","assess") and response.get("ended") is not True):
                incomplete += 1
            ms = (d.get(stage) or {}).get("ms")
            if (d.get(stage) or {}).get("reuse"):
                reused += 1
            if type(ms) in (int, float) and math.isfinite(ms) and ms >= 0 and d[stage].get("status") == 200:
                stages[stage].append(ms)
    for file in (root / "trace").glob("*.json"):
        t = json.loads(file.read_text())
        key = t["key"]
        if key not in outputs or type(t.get("run")) is not int or t["run"] != 1:
            raise ValueError(f"unmatched trace {file.name}")
        captured[file.stem] = (key, t.get("stage"))
        cpu_receipts[key][file.stem] = {name: t[name] for name in (
            "processSession", "stage", "status", "failed", "replay", "caseCpu", "stageCpuToHeadersUs"
        ) if name in t}
        if t.get("processSession") != outputs[key].get("processSession"):
            session_errors += 1
        if t.get("terminologyCache") != "empty-v1":
            term_receipt_errors += 1
        if t.get("replay"):
            replayed += 1
            continue  # 已在驱动 memoHits 中计数。
        trace_cpu[key][t.get("stage")].append(t.get("stageCpuToHeadersUs"))
        calls[key] += 1
        prompt = t.get("sys") or ""
        kind = task_kind(prompt)
        stage_name = routes.get(t.get("stage"), "unassigned")
        stage_calls[stage_name][key] += 1
        # 两份任务表各记一次。主生成另按实际发出阶段统计，含分半、重试和失败请求。
        costs = [task_cost[kind], detail_cost[task_detail(kind, prompt)]]
        if kind == "main":
            costs.append(main_cost[stage_name])
        for cost in costs:
            cost["network_calls"] += 1
        n = (t.get("usage") or {}).get("prompt_tokens")
        status = t.get("status")
        failed = type(status) is not int or status != 200 or t.get("failed", False) is not False
        if failed:
            failed_calls += 1
        if type(n) is not int or n < 1 or failed:
            # 只输出固定原因。上游没有响应与成功响应不含用量须区分，缺证仍使覆盖检查失败。
            reason = ("invalid_status" if type(status) is not int else "no_response" if status == 0
                      else "http" if status != 200 else "capture_failed" if failed else "no_usage")
            missing_by_reason[reason] += 1
            usage_missing += 1
            for cost in costs:
                cost["missing_usage"] += 1
            if kind == "main":
                main_missing[stage_name].add(key)
            continue
        tokens[key] += n
        for cost in costs:
            cost["network_prompt_tokens"] += n
        stage_tokens[stage_name][key] += n
        if kind == "main":
            main_sums[stage_name][key] += n
            main[t["stage"]].append(n)
            main_cases[t["stage"]].add(key)
    envelope = cpu_envelope(routes, outputs, cpu_receipts, invalid_cpu_cases)
    cpu_accounting_errors = len(invalid_cpu_cases)

    def memo_counts(m):
        counts = m.get("memoHits")
        if isinstance(counts, dict) and all(type(v) is int and v >= 0 for v in counts.values()):
            return sum(counts.values())
        return None
    hits = {k: memo_counts(m) for k, m in outputs.items()}
    cpu = [n for m in outputs.values() if type(n := m.get("processCpuMs")) in (int, float) and math.isfinite(n) and n >= 0]
    logical = [calls[k] + hits[k] for k in outputs if hits[k] is not None]
    if args.fixed_set and len(outputs) != expected:
        protocol_errors += 1
    limits = {
        "protocol": not protocol_errors,
        "receipts": bool(requested) and not invalid_manifest and requested == captured,
        "coverage": bool(outputs) and set(calls) == set(outputs) and not usage_missing
                    and all(n == 0 for n in hits.values()) and not replayed and not reused,
        "stages": not incomplete and "unassigned" not in stage_calls and all(
            len(stages[name]) == len(outputs) == len(stage_cpu[name]) for name in routes.values()),
        "cold": bool(sessions) and not session_errors and not term_errors and not term_receipt_errors
                    and all("cpuProfile" not in m and type(m.get("concurrency")) is int and type(m.get("shards")) is int
                    and m["concurrency"] == m["shards"] == 1 and m.get("direct") is True
                    and m.get("forceFresh") is True for m in outputs.values()),
        "calls": bool(logical) and max(logical) <= 12,
        "tokens": bool(tokens) and max(tokens.values()) <= 30000,
        "main": all(main_cases[k] == set(outputs) and main[k] and max(main[k]) <= 8000 for k in ("diagnose", "prescribe")),
        "cpu": not cpu_accounting_errors and bool(cpu) and len(cpu) == len(outputs) and max(cpu) <= 200,
        "latency": all(len(stages[k]) == len(outputs) and stages[k] and statistics.median(stages[k]) <= 7000
                       for k in ("diagnose", "prescribe")),
    }
    by_stage = {name: {"network_calls":stats([stage_calls[name][k] for k in outputs]),
                       "network_prompt_tokens":stats([stage_tokens[name][k] for k in outputs]),
                       "request_process_cpu_ms":stats(stage_cpu[name])}
                for name in routes.values()}
    # 原 main_tokens 和 8000 门槛按单次调用。另报同例同阶段的累计值。
    # 报告中的总量计入所有已知用量。无主生成、部分缺用量或清单对不上时不以零/部分和充当整例样本。
    main_by_stage = {}
    for name in dict.fromkeys([*routes.values(), *main_cost]):
        sums, missing = main_sums[name], main_missing[name]
        complete = [n for key, n in sums.items() if key not in missing] if limits["receipts"] else []
        main_by_stage[name] = {
            **main_cost[name],
            "cases_with_calls": len(sums.keys() | missing),
            "case_prompt_tokens": stats(complete),
            "cases_over_8000": sum(n > 8000 for n in complete) if complete else None,
        }
    # 请求、响应头与封账边界均不能隔离流内复核、预建兜底、并行预取和实际收尾。
    # cpu_envelope 只分解进程开销。200 ms 仍按整例判断，不减去任何窗口。
    postprocess_cpu = {"status": "no_evidence", "reason": "no_finalization_cpu_boundary",
                       "observed": 0, "unavailable": len(outputs)}
    return {"cases": len(outputs), "by_stage":by_stage, "incomplete":incomplete, "unassigned_calls":sum(stage_calls["unassigned"].values()),
            "process_sessions":len(sessions), "process_session_errors":session_errors,
            "terminology_cache_hits":term_hits, "terminology_hit_cases":term_hits_cases,
            "terminology_isolation_errors":term_errors, "terminology_receipt_errors":term_receipt_errors,
            "fixed_set":args.fixed_set, "protocol_errors":protocol_errors, "task_totals":dict(sorted(task_cost.items())),
            "task_breakdown":dict(sorted(detail_cost.items())), "main_by_stage":main_by_stage, "postprocess_cpu":postprocess_cpu,
            "invalid_manifest":invalid_manifest, "missing_receipts":len(requested.keys()-captured.keys()),
            "extra_receipts":len(captured.keys()-requested.keys()),
            "misassigned_receipts":sum(requested[k]!=captured[k] for k in requested.keys() & captured.keys()),
            "network_calls": stats(calls.values()), "memo_hits": sum(n for n in hits.values() if n is not None),
            "replayed_traces": replayed, "stage_reuse": reused, "failed_calls": failed_calls,
            "logical_calls": stats(logical), "network_prompt_tokens": stats(tokens.values()), "missing_usage": usage_missing, "missing_by_reason": dict(missing_by_reason),
            "main_tokens": {k: stats(v) for k, v in main.items()}, "process_cpu_ms": stats(cpu),
            "cpu_accounting_errors": cpu_accounting_errors, "cpu_envelope": envelope,
            "after_first_headers": response_work(routes, outputs, trace_cpu, not cpu_accounting_errors
                and not replayed and not reused and limits["receipts"] and limits["cold"]),
            "stage_ms": {k: stats(v) for k, v in stages.items()}, "failed": [k for k,v in limits.items() if not v]}

report = {str(root): budget(root) for root in args.dirs}
text = json.dumps(report, ensure_ascii=False, indent=1)
print(text)
if args.json:
    args.json.write_text(text)
if args.strict and any(v["failed"] for v in report.values()):
    raise SystemExit(1)
