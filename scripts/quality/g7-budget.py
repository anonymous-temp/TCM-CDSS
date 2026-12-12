#!/usr/bin/env python3
"""G7 预算（重做基线，2026-12-12）：每条链、每阶段的模型调用数、提示词字数、输出字数与时延。

读 regress-customer-shape 输出目录下的 trace/（capture-model-calls-als.mjs）与各病例结果里的阶段耗时。
记忆回放命中的调用不经过 fetch，不计入（回放臂的调用数只反映真调用）。
用法：python3 g7-budget.py <outDir> [--json out.json]
"""
import json, os, sys, glob, statistics, collections

args = sys.argv[1:]
out_json = args[args.index("--json") + 1] if "--json" in args else None
dirs = [a for i, a in enumerate(args) if not a.startswith("--") and (i == 0 or args[i - 1] != "--json")]

def pct(values, q):
    if not values:
        return None
    values = sorted(values)
    return values[min(len(values) - 1, int(round(q * (len(values) - 1))))]

report = {}
for d in dirs:
    per_case = collections.defaultdict(lambda: collections.Counter())
    chars_in = collections.defaultdict(lambda: collections.Counter())
    tasks = collections.Counter()
    main_prompt = collections.defaultdict(list)
    for f in glob.glob(os.path.join(d, "trace", "*.json")):
        try:
            t = json.load(open(f))
        except Exception:
            continue
        key, stage = t.get("key"), t.get("stage") or "?"
        per_case[key][stage] += 1
        chars_in[key][stage] += int(t.get("promptChars") or 0)
        tasks[(stage, str(t.get("sys", ""))[:24])] += 1
        if str(t.get("sys", "")).startswith("你是中医 CDSS AI Agent"):
            main_prompt[stage].append(int(t.get("promptChars") or 0))
    stage_ms = collections.defaultdict(list)
    for f in glob.glob(os.path.join(d, "*.r1.json")):
        out = json.load(open(f))
        for stage in ("question", "redFlags", "diagnose", "prescribe", "assess"):
            ms = (out.get(stage) or {}).get("ms")
            if isinstance(ms, (int, float)):
                stage_ms[stage].append(ms)
    calls = [sum(c.values()) for c in per_case.values()]
    chars = [sum(c.values()) for c in chars_in.values()]
    summary = {
        "cases_with_trace": len(per_case),
        "calls_per_chain": {"p50": pct(calls, .5), "p90": pct(calls, .9), "mean": round(statistics.mean(calls), 1) if calls else None},
        "prompt_chars_per_chain": {"p50": pct(chars, .5), "p90": pct(chars, .9)},
        "calls_per_stage_mean": {s: round(statistics.mean([c.get(s, 0) for c in per_case.values()]), 1) for s in ("question", "red-flags", "diagnose", "prescribe", "assess")} if per_case else {},
        "main_prompt_chars": {s: {"p50": pct(v, .5), "n": len(v)} for s, v in main_prompt.items()},
        "stage_ms": {s: {"p50": pct(v, .5), "p90": pct(v, .9), "n": len(v)} for s, v in stage_ms.items()},
        "top_tasks": [[s, k, n] for (s, k), n in tasks.most_common(25)],
    }
    report[d] = summary
    print(d)
    print(json.dumps(summary, ensure_ascii=False, indent=1))
if out_json:
    json.dump(report, open(out_json, "w"), ensure_ascii=False, indent=1)
