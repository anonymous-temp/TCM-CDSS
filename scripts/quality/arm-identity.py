"""检查每对首轮测量的版本、冷启动和同日条件。只输出原因计数。"""
import argparse
from collections import Counter
from datetime import datetime, timezone, timedelta
import json
from pathlib import Path
import re
import runpy

terms_evidence = runpy.run_path(str(Path(__file__).with_name("cold-terms.py")))["terms_evidence"]
sessions = set()

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("baseline", type=Path)
parser.add_argument("candidate", type=Path)
parser.add_argument("--candidate-digest", required=True)
parser.add_argument("--strict", action="store_true")
parser.add_argument("--json", type=Path)
args = parser.parse_args()
reference = json.loads(Path(__file__).with_name("reference-digests.json").read_text())["sourceDigest"]
clinic_time = timezone(timedelta(hours=8))
failures = Counter()
profiles = set()

def digest(value):
    return isinstance(value, str) and bool(re.fullmatch("[0-9a-f]{64}", value))

def read_record(root, filename, pipeline, expected):
    row = json.loads((root / filename).read_text())
    m = row.get("measurement") or {}
    if (filename != f'{row.get("key")}.r1.json' or type(row.get("run")) is not int or row["run"] != 1
            or not isinstance(row.get("caseId"), str) or not row["caseId"].strip()):
        failures["caseIdentity"] += 1
    if m.get("pipeline") != pipeline or m.get("sourceDigest") != expected:
        failures["source"] += 1
    if pipeline == "v2":
        if digest(m.get("pipelineDigest")):
            profiles.add(m["pipelineDigest"])
        else:
            failures["missingProfile"] += 1
    hits = m.get("memoHits")
    if not terms_evidence(row) or m["processSession"] in sessions:
        failures["terminologyIsolation"] += 1
    else:
        sessions.add(m["processSession"])
    if (m.get("direct") is not True or m.get("forceFresh") is not True or not isinstance(hits, dict)
            or any(type(n) is not int or n != 0 for n in hits.values())
            or any((row.get(k) or {}).get("reuse") for k in ("question","redFlags","diagnose","prescribe","assess"))):
        failures["reuse"] += 1
    try:
        start, finish = (datetime.fromisoformat(row[k]) for k in ("startedAt", "finishedAt"))
        if start.tzinfo is None or finish.tzinfo is None or finish < start:
            raise ValueError
        day = start.astimezone(clinic_time).date()
    except (ValueError, KeyError, TypeError):
        failures["invalidClock"] += 1
        day = None
    return day, row.get("caseId")

if not digest(args.candidate_digest) or args.candidate_digest == reference:
    failures["candidate"] += 1
a, b = ({f.name for f in root.glob("*.r1.json")} for root in (args.baseline, args.candidate))
if not a or a != b:
    failures["caseSet"] += 1
for filename in sorted(a & b):
    day_a, id_a = read_record(args.baseline, filename, "v1", reference)
    day_b, id_b = read_record(args.candidate, filename, "v2", args.candidate_digest)
    if day_a != day_b:
        failures["differentDays"] += 1
    if id_a == id_b:
        failures["sharedSession"] += 1
if len(profiles) != 1:
    failures["profile"] += 1
summary = {"pairs":len(a & b), "failures":dict(failures), "profiles":sorted(profiles)}
text = json.dumps(summary, sort_keys=True)
print(text)
if args.json:
    args.json.write_text(text)
if args.strict and failures:
    raise SystemExit(1)
