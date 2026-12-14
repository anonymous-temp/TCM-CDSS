#!/usr/bin/env python3
"""逐例复核 G5 逐句来源和 G7 各阶段用量。只输出数量及失败原因码。"""
import argparse
import collections
import hashlib
import json
import math
import re
import runpy
from pathlib import Path

terms_evidence = runpy.run_path(str(Path(__file__).with_name("cold-terms.py")))["terms_evidence"]

STAGES = ("diagnose", "prescribe", "assess")
ROUTES = {"question": "question", "red-flags": "redFlags", **{stage: stage for stage in STAGES}}
FIXED = re.compile(r"(?:m05\.(?:fixed\.(?:sentence|timeline/\d+|cell/\d+/(?:time|action|(?:indicators|triggers)/\d+))|dimension\.heading)|m04\.toxicity\.notice)")


def number(n):
    return type(n) in (int, float) and math.isfinite(n) and n >= 0


def valid_plan_line(line, record, closed):
    """独立重算关系栏整句、交付行和规划行的对应。核验表决记录不能抵作模型调用。"""
    pos = re.fullmatch(r"/formula/patentAndWestern/([0-5])/relationship", line["path"])
    source = re.fullmatch(r"m04\.plan\.relationship/([0-5])", line["raw"])
    if not pos or not source or line["stage"] != "prescribe" or len(record["plans"]) != 1:
        return False
    rows = record["medicines"]
    if not isinstance(rows, list) or int(pos[1]) >= len(rows):
        return False
    row = rows[int(pos[1])]
    if not isinstance(row, dict) or not closed.medicine_notice(row):
        return False
    def digest(value):
        return hashlib.sha256(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()
    plan = record["plans"][0]
    fields = plan.get("fields")
    return (plan.get("stage") == "prescribe" and plan.get("run") == 1
            and isinstance(fields, list) and int(source[1]) < len(fields) <= 6
            and all(isinstance(s, str) and re.fullmatch("[a-f0-9]{64}", s) for s in fields)
            and len(set(fields)) == len(fields) and digest(fields) == plan.get("digest")
            and fields[int(source[1])] == digest([row[k] for k in ("type","name","evidenceId","evidenceFingerprint","relationship")])
            and hashlib.sha256(row["relationship"].removesuffix("。").encode()).hexdigest()[:16] == line["sha"])


def valid_western_line(line, record, trace, closed):
    """从本次真实规划回包重算定位，不能用任意同阶段回包替代。"""
    dest = re.fullmatch(r"/formula/patentAndWestern/([0-5])/correspondingProblem", line["path"])
    src = re.fullmatch(r"westernMedicines/([0-2])/correspondingProblem", line["raw"])
    rows = record.get("medicines")
    plans = record.get("plans", [])
    if (not src or not dest or line["stage"] != "prescribe" or line["verdict"] != "in_raw"
            or not isinstance(rows, list) or int(dest[1]) >= len(rows) or len(plans) != 1):
        return False
    row = rows[int(dest[1])]
    if closed.western_problem(row, plans[0], trace) != int(src[1]):
        return False
    problem = row["correspondingProblem"]
    return (sum(isinstance(v,dict) and v.get("evidenceId")==row["evidenceId"] for v in rows)==1
            and hashlib.sha256(problem.strip().encode()).hexdigest()[:16] == line["sha"])


def precaution_origin(row):
    return (row.get("verdict")=="template" and
            (str(row.get("raw","")).startswith(("m04.dose.", "m04.pregnancy.", "m04.toxicity.")) or
             (row.get("stage")=="prescribe" and str(row.get("path","")).startswith("/nonPharma/precautions/"))))


def precaution_identity(row):
    return tuple(row.get(k) for k in ("key","stage","raw","path","sha","call","verdict"))


def replay_evidence(root):
    # 只从本次病例和原始调用重建，G5 报告的摘要或模板名均不能代替复算。
    auditor = runpy.run_path(str(Path(__file__).with_name("g5-faithfulness.py")))
    rebuilt=[]
    auditor["audit"](str(root),evidence=rebuilt)
    return rebuilt


def replay_precautions(root, evidence):
    if not any(map(precaution_origin,evidence)):
        return ()
    return [row for row in replay_evidence(root) if precaution_origin(row)]


DIAGNOSIS_TEMPLATES = {
    "m03.collection.policy/0": "/management/mustCollect/0",
    "m03.axis.location/0": "/pathogenesis/locationDifferentiation/resolutionReason",
    "m03.axis.nature/0": "/pathogenesis/natureDifferentiation/resolutionReason",
    "m03.red.item/0": "/pathogenesis/uncertainties/0/item",
    "m03.red.reason/0": "/pathogenesis/uncertainties/0/reason",
    "m03.red.required/0": "/management/mustCollect/0",
    "m03.red.loop/0": "/management/redFlagLoop",
    "m03.red.followup/0": "/management/followupSafetyNet",
}


def diagnosis_origin(row):
    return (row.get("stage") == "diagnose" and row.get("verdict") == "template" and "call" not in row and
            row.get("path") and DIAGNOSIS_TEMPLATES.get(row.get("raw")) == row["path"])


def authored_followup(record, trace):
    """预取可以在开方时发出，只有被本例随访终稿实际采用的完整回包可作证。"""
    receipts = record.get("followups", [])
    if len(receipts) != 1 or trace.get("stage") not in ("prescribe", "assess"):
        return False
    decision = receipts[0]
    raw = trace.get("content")
    return (str(trace.get("sys", "")).startswith("你是中医门诊随访方案的撰写者")
            and trace.get("finishReason") == "stop" and isinstance(raw, str) and bool(raw.strip())
            and decision.get("key") == trace.get("key") and decision.get("stage") == "assess"
            and decision.get("part") == "followup" and type(decision.get("run")) is int and decision["run"] == 1
            and number(trace.get("t")) and number(decision.get("t")) and trace["t"] <= decision["t"]
            and decision.get("source") == hashlib.sha256(raw.encode()).hexdigest())


def receipt_counts(rows):
    return collections.Counter(json.dumps(row,sort_keys=True,ensure_ascii=False,separators=(",",":")) for row in rows)


def check_sentences(records, calls, summary, evidence, *, precautions=(), replayed=None):
    pending=collections.Counter(precaution_identity(row) for row in precautions)
    closed = runpy.run_path(str(Path(__file__).with_name("g5-closed-templates.py")))["Closed"](str(Path(__file__).resolve().parents[2]))
    errors = collections.Counter()
    # 即使有人同时改动逐句清单、计数和摘要，独立复算也必须逐条一致，顺序不影响结论。
    if replayed is not None and receipt_counts(evidence) != receipt_counts(replayed):
        errors["replay"] += 1
    verified_dx = collections.Counter(precaution_identity(row) for row in replayed or [] if diagnosis_origin(row))
    observed = collections.Counter()
    stages = set()
    rows = 0
    if not records or summary.get("cases") != len(records) or summary.get("missing_main") != {}:
        errors["incomplete"] += 1
    for line in evidence:
        rows += 1
        key, stage, path = (line.get(k) for k in ("key", "stage", "path"))
        if (key not in records or stage not in STAGES or not isinstance(path, str)
                or not path.startswith("/") or not re.fullmatch("[a-f0-9]{16}", str(line.get("sha")))):
            errors["identity"] += 1
            continue
        stages.add((key, stage))
        section = "followup" if stage == "assess" else path.split("/")[1]
        verdict = line.get("verdict")
        observed[stage+"."+section, verdict] += 1
        if verdict not in ("template", "in_raw"):
            errors["unattributed"] += 1
            continue
        origin, ref = line.get("raw"), line.get("call")
        if not isinstance(origin, str) or not origin or any(p in ("", ".", "..") for p in origin.split("/")):
            errors["pointer"] += 1
            continue
        if verdict == "template" and stage == "diagnose":
            guard = precaution_identity(line)
            if not diagnosis_origin(line) or verified_dx[guard] != 1:
                errors["template"] += 1
            else:
                del verified_dx[guard]
            continue
        if precaution_origin(line):
            guard=precaution_identity(line)
            if (stage!="prescribe" or ref is not None or not re.fullmatch(r"/nonPharma/precautions/\d+",path)
                    or pending[guard]!=1):
                errors["template"] += 1
            else:
                del pending[guard]
            continue
        if verdict == "template" and ref is None:
            if origin.startswith("m04.plan."):
                if not valid_plan_line(line, records[key], closed):
                    errors["template"] += 1
            elif not FIXED.fullmatch(origin) or (origin.startswith("m05.") and stage != "assess") or (
                    origin.startswith("m04.") and stage != "prescribe"):
                errors["template"] += 1
            continue
        if verdict == "template" and (stage != "prescribe" or
                not re.fullmatch(r"/formula/modifications/\d+/trigger", path) or
                not re.fullmatch(r"rows/\d+/trigger", origin)):
            errors["template"] += 1
        trace = calls.get(ref)
        if (origin.startswith("westernMedicines/") or str((trace or {}).get("sys","")).startswith("你是门诊用药候选规划器")) and not valid_western_line(
                line, records[key], trace, closed):
            errors["planner_source"] += 1
        if (not trace or trace.get("key") != key or type(trace.get("run")) is not int or trace["run"] != 1
                or (not authored_followup(records[key], trace) if stage == "assess" else trace.get("stage") != stage)
                or trace.get("status") != 200 or trace.get("failed") or trace.get("replay")
                or trace.get("finishReason") not in ("stop", "tool_calls")):
            errors["call"] += 1
    if pending or verified_dx:
        errors["missing_template"] += sum(pending.values()) + sum(verified_dx.values())
    expected = collections.Counter()
    for section, counts in summary.get("sentence_in_raw", {}).items():
        if counts.get("not_in_raw", 0):
            errors["missing_origin"] += 1
        for verdict in ("in_raw", "template"):
            value = counts.get(verdict, 0)
            if type(value) is not int or value < 0:
                errors["invalid_count"] += 1
            else:
                expected[section, verdict] = value
    if not rows or expected != observed:
        errors["count"] += 1
    missing = {(key, stage) for key in records for stage in STAGES} - stages
    if missing:
        errors["empty_stage"] += len(missing)
    return {"sentences": rows, "stages": len(stages), "errors": dict(errors)}


def check_budget(records, calls, budget):
    errors = collections.Counter()
    if not records or len(records) != budget.get("cases") or budget.get("failed") != []:
        errors["g7"] += 1
    ids = set()
    sessions = set()
    observations = collections.defaultdict(list)
    for key, record in records.items():
        measurement = record["measurement"]
        session = measurement.get("processSession")
        if record.get("source_terms_invalid") or not terms_evidence(record):
            errors["terminologyIsolation"] += 1
        if not isinstance(session,str) or not re.fullmatch("[a-f0-9]{32}",session) or session in sessions:
            errors["session"] += 1
        else:
            sessions.add(session)
        routes = {r: stage for r, stage in ROUTES.items() if r != "question" or record.get("followup") != "none"}
        cpu = measurement.get("stageCpuMs") or {}
        total = measurement.get("processCpuMs")
        if (not number(total) or total > 200 or set(cpu) != set(routes) or not all(map(number, cpu.values()))
                or math.fsum(cpu.values()) > total + 1e-7):
            errors["cpu"] += 1
        count, tokens = collections.Counter(), collections.Counter()
        for row in measurement.get("traceRequests") or []:
            rid, route = row.get("id"), row.get("stage")
            t = calls.get(rid) or {}
            if t.get("processSession") != session:
                errors["session"] += 1
            if t.get("terminologyCache") != "empty-v1":
                errors["terminologyReceipt"] += 1
            if (rid in ids or route not in routes or t.get("key") != key or t.get("stage") != route
                    or t.get("status") != 200 or t.get("replay") or t.get("failed") or t.get("run") != 1):
                errors["trace"] += 1
                continue
            ids.add(rid)
            count[route] += 1
            cost = (t.get("usage") or {}).get("prompt_tokens")
            if type(cost) is not int or cost <= 0:
                errors["usage"] += 1
            else:
                tokens[route] += cost
        if sum(count.values()) > 12 or not count:
            errors["calls"] += 1
        if sum(tokens.values()) > 30000:
            errors["tokens"] += 1
        for route, stage in routes.items():
            for metric, value in (("network_calls", count[route]), ("network_prompt_tokens", tokens[route]),
                                  ("request_process_cpu_ms", cpu.get(route))):
                if number(value):
                    observations[stage, metric].append(value)
    if budget.get("process_sessions") != len(sessions) or budget.get("process_session_errors") != 0:
        errors["session"] += 1
    if ids != set(calls):
        errors["manifest"] += 1
    report = budget.get("by_stage") or {}
    if set(report) != {k[0] for k in observations}:
        errors["stages"] += 1
    for (stage, metric), values in observations.items():
        stats = report.get(stage, {}).get(metric, {})
        if (len(values) != len(records) or stats.get("n") != len(values)
                or stats.get("max") != max(values) or stats.get("mean") != round(sum(values)/len(values), 1)):
            errors["stage_totals"] += 1
    return {"calls": len(ids), "stages": len(report), "errors": dict(errors)}


def receipt_data(root):
    records, calls = {}, {}
    for f in root.glob("*.r1.json"):
        d = json.loads(f.read_bytes())
        if f.name != d["key"] + ".r1.json" or d["run"] != 1 or d["key"] in records:
            raise ValueError("invalid case identity")
        result = (d.get("prescribe") or {}).get("structured") or {}
        records[d["key"]] = {"measurement": d["measurement"], "followup": d["followup"],
                             "source_terms_invalid": not terms_evidence(d),
                             "medicines": (result.get("formula") or {}).get("patentAndWestern"), "plans": [], "followups": []}
    for f in (root / "trace" / "decisions").glob("*.json"):
        receipt = json.loads(f.read_bytes())
        if receipt.get("part") == "medicine_plan" and receipt.get("key") in records:
            records[receipt["key"]]["plans"].append(receipt)
        if receipt.get("part") == "followup" and receipt.get("key") in records:
            records[receipt["key"]]["followups"].append(receipt)
    for f in (root / "trace").glob("*.json"):
        t = json.loads(f.read_bytes())
        calls[f.stem] = {k: t.get(k) for k in ("key", "run", "stage", "status", "replay", "failed", "finishReason", "usage", "processSession", "terminologyCache")}
        if str(t.get("sys","")).startswith(("你是门诊用药候选规划器", "你是中医门诊随访方案的撰写者")):
            calls[f.stem].update({k:t.get(k) for k in ("sys","t","content")})
    return records, calls


def validate(root, folder):
    records, calls = receipt_data(root)
    summary = json.loads((folder / "G5-B.json").read_bytes())[str(root)]["summary"]
    budget = json.loads((folder / "G7.json").read_bytes())[str(root)]
    evidence = folder / "G5-B-sentences.jsonl"
    with evidence.open() as stream:
        rows = list(map(json.loads,stream))
    replayed = replay_evidence(root)
    sentences = check_sentences(records, calls, summary, rows, replayed=replayed,
                                precautions=[r for r in replayed if precaution_origin(r)])
    with evidence.open("rb") as stream:
        sentences["sha256"] = hashlib.file_digest(stream, "sha256").hexdigest()
    if sentences["sha256"] != summary.get("evidenceSha256"):
        sentences["errors"]["digest"] = 1
    return {"cases": len(records), "I9": sentences, "I25": check_budget(records, calls, budget)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("report", type=Path)
    parser.add_argument("--json", type=Path, required=True)
    parser.add_argument("--strict", action="store_true")
    args = parser.parse_args()
    result = validate(args.root, args.report)
    args.json.write_text(json.dumps(result, ensure_ascii=False, indent=2))
    if args.strict and any(result[i]["errors"] for i in ("I9", "I25")):
        raise SystemExit(1)
