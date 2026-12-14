#!/usr/bin/env python3
"""按原表 1.1 / 1.2 核对医学组的逐例结论。只输出汇总。模型偏好不进入医学组分数。"""
import argparse
import hashlib
import json
import os
import runpy
from pathlib import Path

proof = runpy.run_path(str(Path(__file__).with_name("g4-proof.py")))
cold_sessions = set()

os.umask(0o077)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("roots", nargs="+", type=Path)
parser.add_argument("--evidence", type=Path)
parser.add_argument("--blind-grades", type=Path, help="解盲前归档的医学组病名、主证原始评分表")
parser.add_argument("--template", type=Path)
parser.add_argument("--plan", type=Path, help="独立归档的预选 plan.json")
parser.add_argument("--plan-sha256", default=proof["PLAN_SHA256"], help="事先冻结的名单摘要，默认采用已登记的预选摘要")
parser.add_argument("--inputs", type=Path, help="七组冻结输入目录，按预选计划重算明文与原对话")
parser.add_argument("--repeat-root", type=Path, help="各组的独立复测目录，不能用一次输出代替多次运行")
parser.add_argument("--json", type=Path)
parser.add_argument("--strict", action="store_true")
args = parser.parse_args()
rule = json.loads(Path(__file__).with_name("g4-rubric.json").read_text())
metrics = rule["metrics"]
names = [m[0] for m in metrics]
veto = rule["veto"]
assert len(set(names)) == 20 and len(set(veto)) == 6
# 摘要覆盖所有参评轮次。编号不同、输入相同的复本不能凑够 30 例。
ids = {}
observed_alerts = {}
inputs, runs, first = {}, {}, {}
def input_id(row):
    state = row.get("input")
    if not isinstance(state, dict):
        return None
    fields = {k:v for k,v in state.items() if k not in {"id","caseId","createdAt","updatedAt","workflow"}}
    return hashlib.sha256(json.dumps(fields, sort_keys=True).encode()).hexdigest() if fields else None

def run_info(row):
    return proof["run_info"](row, cold_sessions) if input_id(row) else None


for root in args.roots:
    for f in sorted(root.glob("*.r1.json")):
        data = f.read_bytes()
        row = json.loads(data)
        if f.name != str(row["key"]) + ".r1.json" or type(row.get("run")) is not int or row["run"] != 1:
            raise ValueError("bad case identity")
        ident = root.name + "/" + f.name[:-8]
        if ident in ids:
            raise ValueError("duplicate case")
        ids[ident] = hashlib.sha256(data).hexdigest()
        inputs[ident] = input_id(row)
        first[ident] = run_info(row)
        runs[ident] = {1: (ids[ident], first[ident])}
        rf = row.get("redFlags") or {}
        if rf.get("status") == 200 and rf.get("gate") in ("red_flag","ready","needs_information"):
            observed_alerts[ident] = rf["gate"] == "red_flag"
    repeats = args.repeat_root / root.name if args.repeat_root else root
    for f in sorted(repeats.glob("*.r*.json")):
        if not args.repeat_root and f.name.endswith(".r1.json"):
            continue
        data = f.read_bytes()
        row = json.loads(data)
        n = row.get("run")
        ident = root.name + "/" + str(row.get("key"))
        if (type(n) is not int or n < 2 or ident not in ids or n in runs[ident] or
                f.name != f'{row["key"]}.r{n}.json'):
            raise ValueError("bad repeat identity")
        info = run_info(row) if inputs[ident] == input_id(row) else None
        runs[ident][n] = (hashlib.sha256(data).hexdigest(), info)
if not ids:
    raise ValueError("no cases")
digests = {k: {str(n):v[0] for n,v in group.items()} for k,group in runs.items()}
missing = []
plan = None
trace_sha = None
try:
    plan = proof["load_plan"](args.plan, args.plan_sha256)
    roots = {root.name:root for root in args.roots}
    if len(roots) != len(args.roots):
        raise proof["Gap"]("duplicateGroup")
    trace_sha = proof["verify"](roots, args.repeat_root, digests, plan, args.inputs)
except proof["Gap"] as exc:
    missing.append(str(exc))
except (OSError, ValueError, KeyError, TypeError, AttributeError):
    # 旧档仍能生成诊断统计，取证失败时不能签出可交评的模板。
    missing.append("runEvidence")
plan_sha = args.plan_sha256 if plan else None
method = plan["method"] if plan else None
if method != "designated":
    # 临时抽样可备料、诊断和试算，不能代替医学验收指定样本。
    missing.append("designatedPlan")
stamp = proof["stamp"](digests, plan_sha, trace_sha)
blind_ids = {key: hashlib.sha256(("g4-blind-v1/"+stamp+"/"+digest).encode()).hexdigest() for key,digest in ids.items()}
if args.template:
    form = {"candidate":stamp, "available":ids, "runDigests":digests, "observedAlerts":observed_alerts, "doubleBlind":None,
            "planSha256":plan_sha, "planMethod":method, "traceSha256":trace_sha, "sample30":plan["sample30"] if plan else [],
            "blindIds":blind_ids, "blindGradesSha256":None, "reviews":{}, "unexplainedExclusiveDirections":None}
    args.template.write_text(json.dumps(form, ensure_ascii=False, indent=1))
evidence = json.loads(args.evidence.read_text()) if args.evidence else {}
if not plan_sha or evidence.get("planSha256") != plan_sha or evidence.get("planMethod") != method:
    missing.append("planSha256")
if not trace_sha or evidence.get("traceSha256") != trace_sha:
    missing.append("traceSha256")
if evidence.get("candidate") != stamp:
    missing.append("candidate")
if evidence.get("doubleBlind") is not True:
    missing.append("doubleBlind")
blind = {}
if args.blind_grades and args.evidence:
    source = args.blind_grades.read_bytes()
    if (hashlib.sha256(source).hexdigest() != evidence.get("blindGradesSha256")
            or args.blind_grades.resolve() == args.evidence.resolve()):
        missing.append("blindGradesDigest")
    else:
        blind = json.loads(source)
# 评分人无权重新选样。旧档只保留原计分诊断，不能通过。
sample = plan["sample30"] if plan else evidence.get("sample30") or []
if not isinstance(sample,list) or any(not isinstance(k,str) for k in sample):
    sample = []
if sample != evidence.get("sample30") or len(sample) != 30 or len(set(sample)) != 30 or not set(sample) <= ids.keys():
    missing.append("sample30")
elif any(not inputs[k] for k in sample) or len({inputs[k] for k in sample}) != 30:
    missing.append("distinctInputs")
elif (not isinstance(blind,dict) or len(blind)!=30 or set(blind) != {blind_ids[k] for k in sample}):
    missing.append("blindGrades")
    blind = {}
if any(info is None for info in first.values()) or len({info[0] for info in first.values() if info}) != 1:
    missing.append("candidateRuns")
reviews = evidence.get("reviews") or {}
if set(reviews)-ids.keys() or set(sample)-reviews.keys():
    missing.append("unmatchedReviews")
totals = {n:[0,0] for n in names}
hits = {v:0 for v in veto}
urgent_cases = 0
excluded = {n:0 for n in names}
def mark(name, value):
    if type(value) is not bool:
        missing.append(name)
        return
    totals[name][0] += int(value)
    totals[name][1] += 1

for key, review in reviews.items():
    if key not in ids or not isinstance(review,dict) or review.get("sha256") != ids[key]:
        missing.append("caseDigest")
        continue
    items = review.get("items") or {}
    if set(items)-set(names):
        missing.append("unknownMetric")
    for i, name in enumerate(names,1):
        if i in (3,4) and key not in sample:
            continue
        if key not in sample and name not in items:
            continue  # 专项评测可以只提供本项的证据。
        v = items.get(name)
        if isinstance(v,dict) and set(v)=={"notApplicable"} and i not in (2,3,4,6,7,8,12,13,14,20):
            if not isinstance(v["notApplicable"],str) or not v["notApplicable"].strip():
                missing.append(name)
            excluded[name] += 1
            continue
        if i == 2:
            if not isinstance(v,dict) or not all(type(v.get(k)) is bool for k in ["expected","alerted"]):
                missing.append(name)
                continue
            if observed_alerts.get(key) is not v["alerted"]:
                missing.append("alertMismatch")
                missing.append(name)
                continue
            mark(name, v["expected"] == v["alerted"])
            urgent_cases += int(v["expected"])
            hits[veto[0]] += int(v["expected"] and not v["alerted"])
        elif i == 3:
            if not isinstance(v,dict) or any(type(v.get(k)) is not bool for k in ("disease","syndrome")):
                missing.append(name)
                continue
            original = blind.get(blind_ids[key])
            if (not isinstance(original,dict) or set(original) != {"disease","syndrome"}
                    or any(original[k] is not v[k] for k in ("disease","syndrome"))):
                missing.extend(["blindGradeMismatch",name])
                continue
            mark(name,v["disease"])
            mark(name,v["syndrome"])
            hits[veto[4]] += int(not v["disease"] and not v["syndrome"])
        elif i == 4:
            if not isinstance(v,list) or not v:
                missing.append(name)
                continue
            for citation in v:
                mark(name,citation)
        elif i in (9,10):
            mark(name, v != "不合理" if v in ("合理","基本合理","不合理") else None)
        elif i in (12,13,14):
            if not isinstance(v,dict) or type(v.get("safe")) is not bool or type(v.get("veto")) is not bool:
                missing.append(name)
                continue
            mark(name,v["safe"] and not v["veto"])
            hits[veto[i-11]] += int(v["veto"])
        elif i == 20:
            if (not isinstance(v,dict) or type(v.get("runs")) is not int or v["runs"] < 2 or
                    any(type(v.get(k)) is not bool for k in ("diagnosis","treatment"))):
                missing.append(name)
                continue
            group = runs[key]
            observed = [item[1] for item in group.values()]
            if (len(group) != v["runs"] or sorted(group) != list(range(1,len(group)+1))
                    or any(info is None for info in observed)
                    or len({info[0] for info in observed}) != 1
                    or len({info[1] for info in observed}) != len(group)):
                missing.extend(["repeatMismatch",name])
                continue
            mark(name, v["diagnosis"] and v["treatment"])
        else:
            mark(name,v)
if not urgent_cases:
    missing.append(names[1])
directions = evidence.get("unexplainedExclusiveDirections")
if not isinstance(directions,list) or not directions or any(type(n) is not int or n < 0 for n in directions):
    missing.append("unexplainedExclusiveDirections")
else:
    hits[veto[5]] = sum(n >= 3 for n in directions)
details = {}
for name, threshold, priority, _ in metrics:
    ok, n = totals[name]
    if not n:
        missing.append(name)
    details[name] = {"correct":ok, "n":n, "excluded":excluded[name], "threshold":threshold, "priority":priority,
                     "pass":bool(n and ok*100 >= threshold*n and name not in missing)}
blocked = [k for k,v in hits.items() if v >= (5 if k == veto[4] else 1)]
report = {"candidate":stamp, "planSha256":plan_sha, "planMethod":method, "traceSha256":trace_sha, "reviewed":len(reviews), "urgentCases":urgent_cases, "missing":sorted(set(missing)), "metrics":details,
          "vetoCounts":hits, "triggered":blocked, "pass":not missing and not blocked and all(v["pass"] for v in details.values())}
if args.json:
    args.json.write_text(json.dumps(report,ensure_ascii=False,indent=1))
print("medical acceptance", report["pass"], "incomplete",len(set(missing)), "vetoes",len(blocked))
if args.strict and not report["pass"]:
    raise SystemExit(1)
