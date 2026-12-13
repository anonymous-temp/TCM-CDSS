#!/usr/bin/env python3
"""两臂逐例对照（重做，2026-12-12）：同一批病例在 A、B 两种代码/口径下的交付差别。

输出：
  - 每阶段状态、是否给剂量、红旗结论是否一致；
  - 关键字段（病名、主证、兼证、治则、治法、选方方向、西医名、方名、药味集合、加减条数、中成药、鉴别条数）逐例异同与计数；
  - 接口形状：两臂出现的字段路径（数组下标归一）与类型是否一致（G1 的近似：只报只在一臂出现的路径）；
  - --list 时把有差别的病例键写进文件，供成对评审只看有差别的病例。
用法：python3 compare-arms.py <armA_dir> <armB_dir> [--json out.json] [--list diffkeys.txt] [--examples N]
"""
import json, os, sys, glob, collections, re, runpy
from pathlib import Path

diagnostic_only = runpy.run_path(str(Path(__file__).with_name("pair-input.py")))["diagnostic_only"]

args = sys.argv[1:]
def opt(name, default=None):
    return args[args.index(name) + 1] if name in args else default
out_json, list_out, n_ex = opt("--json"), opt("--list"), int(opt("--examples", "0"))
pos = [a for i, a in enumerate(args) if not a.startswith("--") and (i == 0 or args[i - 1] not in ("--json", "--list", "--examples"))]
A, B = pos[0], pos[1]

def load(d):
    out = {}
    for f in glob.glob(os.path.join(d, "*.r1.json")):
        x = json.load(open(f))
        if not x.get("key") or x["key"] in out:
            raise ValueError("missing or duplicate key")
        out[x["key"]] = x
    return out

def norm(v):
    return re.sub(r"\s+", "", json.dumps(v, ensure_ascii=False, sort_keys=True)) if not isinstance(v, str) else re.sub(r"\s+", "", v)

def fields(x):
    d = ((x.get("diagnose") or {}).get("structured")) or {}
    p = ((x.get("prescribe") or {}).get("structured")) or {}
    o, t, w = d.get("overview") or {}, d.get("therapy") or {}, ((d.get("westernDiagnosis") or {}).get("primary") or {})
    f = p.get("formula") or {}
    c = (f.get("candidates") or [{}])[0] if isinstance(f, dict) and f.get("candidates") else {}
    herbs = c.get("herbs") or []
    rf = x.get("redFlags") or {}
    # 旧脚本只对照几个标签，单改诊断依据、方义、随访的病例会被漏出盲评。
    def visible(stage):
        return re.sub(r"<!--[\s\S]*?-->", "", (x.get(stage) or {}).get("content") or "").strip()
    return {
        "decision": (x.get("question") or {}).get("decision"),
        "questions": (x.get("question") or {}).get("questions"),
        "warnings": [rf.get(k) for k in ("redFlags", "advisories", "reasons", "level")],
        "text": [visible(k) for k in ("diagnose", "prescribe", "assess")],
        "clinical": [d.get("overview"), d.get("pathogenesis"), d.get("therapy"), w, f, p.get("nonPharma")],
        "redflag": rf.get("gate"), "doseMode": rf.get("mode"),
        "disease": o.get("tcmDiseaseName"), "syndrome": o.get("primarySyndrome"), "secondary": o.get("secondarySyndromes") or [],
        "principle": t.get("overallPrinciple"), "method": t.get("overallMethod"), "direction": o.get("recommendedFormulaDirection"),
        "western": w.get("name"), "diseaseDifferentials": len(o.get("tcmDiseaseDifferentials") or []),
        "formulaName": c.get("name"), "herbs": sorted(h.get("name", "") for h in herbs),
        "doses": sorted(f"{h.get('name')}{h.get('dose')}" for h in herbs),
        "dosed": bool(herbs) and all(h.get("dose") for h in herbs),
        "modifications": len(f.get("modifications") or []) if isinstance(f, dict) else None,
        "patent": sorted(r.get("name", "") for r in (f.get("patentAndWestern") or [])) if isinstance(f, dict) else [],
        "status": [ (x.get(s) or {}).get("status") for s in ("question", "redFlags", "diagnose", "prescribe", "assess") ],
    }

def paths(v, p="", acc=None):
    acc = acc if acc is not None else set()
    if isinstance(v, dict):
        for k, x in v.items():
            paths(x, f"{p}/{k}", acc)
    elif isinstance(v, list):
        for x in v:
            paths(x, f"{p}/[]", acc)
    else:
        acc.add((p, type(v).__name__ if v is not None else "null"))
    return acc

a, b = load(A), load(B)
keys = sorted(set(a) & set(b))
modes = {row.get("auditSkipMode", "customer") for side in (a,b) for row in side.values()}
if len(modes) > 1:
    raise ValueError("mixed input protocols")
same = collections.Counter(); diff = collections.Counter(); examples = collections.defaultdict(list); changed_keys = set()
shape_a, shape_b = collections.Counter(), collections.Counter()
failures = collections.Counter()
for k in keys:
    if diagnostic_only(a[k], b[k], "--diagnostic-skip" in args):
        failures["effectiveConversationChanged"] += 1
        changed_keys.add(k)
    fa, fb = fields(a[k]), fields(b[k])
    if fa["dosed"] and not fb["dosed"]:
        failures["lostDose"] += 1
    if (fa["redflag"], fa["doseMode"]) != (fb["redflag"], fb["doseMode"]):
        failures["gateChanged"] += 1
    for stage in ("question", "redFlags", "diagnose", "prescribe", "assess"):
        for arm, record in (("A", a[k]), ("B", b[k])):
            if stage == "question" and record.get("followup") == "none":
                continue
            if stage == "assess" and not (record.get("prescribe") or {}).get("structured"):
                continue
            v = record.get(stage) or {}
            if v.get("status") != 200 or v.get("ended") is False or v.get("errors"):
                failures[arm + "." + stage] += 1
    for name in fa:
        if norm(fa[name]) == norm(fb[name]):
            same[name] += 1
        else:
            diff[name] += 1; changed_keys.add(k)
            if len(examples[name]) < n_ex:
                examples[name].append(f"{k}: {json.dumps(fa[name], ensure_ascii=False)[:120]} → {json.dumps(fb[name], ensure_ascii=False)[:120]}")
    for stage in ("diagnose", "prescribe"):
        sa = ((a[k].get(stage) or {}).get("structured")); sb = ((b[k].get(stage) or {}).get("structured"))
        if sa: shape_a.update(f"{stage}{p}:{t}" for p, t in paths(sa))
        if sb: shape_b.update(f"{stage}{p}:{t}" for p, t in paths(sb))
only_a = sorted(set(shape_a) - set(shape_b)); only_b = sorted(set(shape_b) - set(shape_a))
summary = {
    "failures": dict(failures), "cases": len(keys), "sameInputs": len(keys) - failures["effectiveConversationChanged"], "onlyA": len(set(a) - set(b)), "onlyB": len(set(b) - set(a)),
    "fieldIdentical": {n: f"{same[n]}/{same[n] + diff[n]}" for n in same | diff},
    "changedCases": len(changed_keys), "skipMode": next(iter(modes), "customer"),
    "questionDecisionChanges": sum((a[k].get("question") or {}).get("decision") !=
                                    (b[k].get("question") or {}).get("decision") for k in keys),
    "shapeOnlyA": only_a[:60], "shapeOnlyB": only_b[:60],
}
print(json.dumps(summary, ensure_ascii=False, indent=1))
for n, ex in examples.items():
    for e in ex:
        print("  ", n, e)
if list_out:
    open(list_out, "w").write("\n".join(sorted(changed_keys)) + "\n")
if out_json:
    json.dump({"summary": summary, "examples": examples}, open(out_json, "w"), ensure_ascii=False, indent=1)

if "--strict" in args and (not keys or failures or set(a) != set(b)):
    sys.exit(1)
