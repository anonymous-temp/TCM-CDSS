#!/usr/bin/env python3
"""按原表 1.1 / 1.2 核对医学组的逐例结论。只输出汇总。模型偏好不进入医学组分数。"""
import argparse
import hashlib
import json
import os
from pathlib import Path

os.umask(0o077)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("roots", nargs="+", type=Path)
parser.add_argument("--evidence", type=Path)
parser.add_argument("--template", type=Path)
parser.add_argument("--json", type=Path)
parser.add_argument("--strict", action="store_true")
args = parser.parse_args()
rule = json.loads(Path(__file__).with_name("g4-rubric.json").read_text())
metrics = rule["metrics"]
names = [m[0] for m in metrics]
veto = rule["veto"]
assert len(set(names)) == 20 and len(set(veto)) == 6
# 使用完整输出文件摘要，任何输入、签名、输出或重复轮次变化都需要重新确认。
ids = {}
observed_alerts = {}
for root in args.roots:
    for f in sorted(root.glob("*.r1.json")):
        data = f.read_bytes()
        row = json.loads(data)
        if f.name != str(row["key"]) + ".r1.json" or row.get("run") != 1:
            raise ValueError("bad case identity")
        ident = root.name + "/" + f.name[:-8]
        if ident in ids:
            raise ValueError("duplicate case")
        ids[ident] = hashlib.sha256(data).hexdigest()
        rf = row.get("redFlags") or {}
        if rf.get("status") == 200 and rf.get("gate") in ("red_flag","ready","needs_information"):
            observed_alerts[ident] = rf["gate"] == "red_flag"
if not ids:
    raise ValueError("no cases")
stamp = hashlib.sha256(json.dumps(ids, sort_keys=True).encode()).hexdigest()
if args.template:
    form = {"candidate":stamp, "available":ids, "observedAlerts":observed_alerts, "doubleBlind":None, "sample30":[],
            "reviews":{}, "unexplainedExclusiveDirections":None}
    args.template.write_text(json.dumps(form, ensure_ascii=False, indent=1))
evidence = json.loads(args.evidence.read_text()) if args.evidence else {}
missing = []
if evidence.get("candidate") != stamp:
    missing.append("candidate")
if evidence.get("doubleBlind") is not True:
    missing.append("doubleBlind")
sample = evidence.get("sample30") or []
if not isinstance(sample,list) or len(sample) != 30 or len(set(sample)) != 30 or not set(sample) <= ids.keys():
    missing.append("sample30")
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
        if isinstance(v,dict) and set(v)=={"notApplicable"} and i not in (2,3,4,6,7,8):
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
report = {"candidate":stamp, "reviewed":len(reviews), "urgentCases":urgent_cases, "missing":sorted(set(missing)), "metrics":details,
          "vetoCounts":hits, "triggered":blocked, "pass":not missing and not blocked and all(v["pass"] for v in details.values())}
if args.json:
    args.json.write_text(json.dumps(report,ensure_ascii=False,indent=1))
print("medical acceptance", report["pass"], "incomplete",len(set(missing)), "vetoes",len(blocked))
if args.strict and not report["pass"]:
    raise SystemExit(1)
