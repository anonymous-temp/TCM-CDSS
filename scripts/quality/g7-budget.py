#!/usr/bin/env python3
"""G7 模型开销。--strict 用单并发冷启动数据验收，不拿回放或缺失值当作零。"""
import argparse
import json
import math
import statistics
from collections import Counter, defaultdict
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("dirs", nargs="+", type=Path)
parser.add_argument("--json", type=Path)
parser.add_argument("--strict", action="store_true")
args = parser.parse_args()

def stats(values):
    if not values:
        return {"n": 0}
    v = sorted(values)
    return {"n": len(v), "p50": statistics.median(v), "p90": v[round(.9*(len(v)-1))],
            "mean": round(statistics.mean(v), 1), "max": v[-1]}

def budget(root):
    outputs = {}
    requested, captured = {}, {}
    invalid_manifest = 0
    routes = {"question":"question", "red-flags":"redFlags", "diagnose":"diagnose", "prescribe":"prescribe", "assess":"assess"}
    stage_cpu, stage_calls, stage_tokens = defaultdict(list), defaultdict(Counter), defaultdict(Counter)
    incomplete = 0
    stages = defaultdict(list)
    main_cases = defaultdict(set)
    reused, replayed, failed_calls = 0, 0, 0
    calls, tokens, main = Counter(), Counter(), defaultdict(list)
    usage_missing = 0
    for file in root.glob("*.r1.json"):
        d = json.loads(file.read_text())
        key = d["key"]
        if key in outputs or file.name != f"{key}.r1.json" or d.get("run") != 1:
            raise ValueError("duplicate or mismatched case")
        outputs[key] = d.get("measurement", {})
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
        for route, stage in routes.items():
            duration = (outputs[key].get("stageCpuMs") or {}).get(route)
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
        if key not in outputs or t.get("run") != 1:
            raise ValueError(f"unmatched trace {file.name}")
        captured[file.stem] = (key, t.get("stage"))
        if t.get("replay"):
            replayed += 1
            continue  # 已在驱动 memoHits 中计数。
        calls[key] += 1
        stage_name = routes.get(t.get("stage"), "unassigned")
        stage_calls[stage_name][key] += 1
        n = (t.get("usage") or {}).get("prompt_tokens")
        if t.get("status") != 200:
            failed_calls += 1
        if type(n) is not int or n < 1 or t.get("status") != 200:
            usage_missing += 1
            continue
        tokens[key] += n
        stage_tokens[stage_name][key] += n
        if (t.get("sys") or "").startswith(("你是中医 CDSS AI Agent", "你是中医CDSS的辨病辨证模块", "你是门诊 CDSS 的西医诊断", "你为医生写一份候选处方")):
            main[t["stage"]].append(n)
            main_cases[t["stage"]].add(key)
    def memo_counts(m):
        counts = m.get("memoHits")
        if isinstance(counts, dict) and all(type(v) is int and v >= 0 for v in counts.values()):
            return sum(counts.values())
        return None
    hits = {k: memo_counts(m) for k, m in outputs.items()}
    cpu = [n for m in outputs.values() if type(n := m.get("processCpuMs")) in (int, float) and math.isfinite(n) and n >= 0]
    logical = [calls[k] + hits[k] for k in outputs if hits[k] is not None]
    limits = {
        "receipts": bool(requested) and not invalid_manifest and requested == captured,
        "coverage": bool(outputs) and set(calls) == set(outputs) and not usage_missing
                    and all(n == 0 for n in hits.values()) and not replayed and not reused,
        "stages": not incomplete and "unassigned" not in stage_calls and all(
            len(stages[name]) == len(outputs) == len(stage_cpu[name]) for name in routes.values()),
        "cold": all("cpuProfile" not in m and type(m.get("concurrency")) is int and type(m.get("shards")) is int
                    and m["concurrency"] == m["shards"] == 1 and m.get("direct") is True
                    and m.get("forceFresh") is True for m in outputs.values()),
        "calls": bool(logical) and max(logical) <= 12,
        "tokens": bool(tokens) and max(tokens.values()) <= 30000,
        "main": all(main_cases[k] == set(outputs) and main[k] and max(main[k]) <= 8000 for k in ("diagnose", "prescribe")),
        "cpu": bool(cpu) and len(cpu) == len(outputs) and max(cpu) <= 200,
        "latency": all(len(stages[k]) == len(outputs) and stages[k] and statistics.median(stages[k]) <= 7000
                       for k in ("diagnose", "prescribe")),
    }
    by_stage = {name: {"network_calls":stats([stage_calls[name][k] for k in outputs]),
                       "network_prompt_tokens":stats([stage_tokens[name][k] for k in outputs]),
                       "request_process_cpu_ms":stats(stage_cpu[name])}
                for name in routes.values()}
    return {"cases": len(outputs), "by_stage":by_stage, "incomplete":incomplete, "unassigned_calls":sum(stage_calls["unassigned"].values()),
            "invalid_manifest":invalid_manifest, "missing_receipts":len(requested.keys()-captured.keys()),
            "extra_receipts":len(captured.keys()-requested.keys()),
            "misassigned_receipts":sum(requested[k]!=captured[k] for k in requested.keys() & captured.keys()),
            "network_calls": stats(calls.values()), "memo_hits": sum(n for n in hits.values() if n is not None),
            "replayed_traces": replayed, "stage_reuse": reused, "failed_calls": failed_calls,
            "logical_calls": stats(logical), "network_prompt_tokens": stats(tokens.values()), "missing_usage": usage_missing,
            "main_tokens": {k: stats(v) for k, v in main.items()}, "process_cpu_ms": stats(cpu),
            "stage_ms": {k: stats(v) for k, v in stages.items()}, "failed": [k for k,v in limits.items() if not v]}

report = {str(root): budget(root) for root in args.dirs}
text = json.dumps(report, ensure_ascii=False, indent=1)
print(text)
if args.json:
    args.json.write_text(text)
if args.strict and any(v["failed"] for v in report.values()):
    raise SystemExit(1)
