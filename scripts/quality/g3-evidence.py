#!/usr/bin/env python3
"""G3 逐项复核：185 个台账编号 × 七组 × 两臂的证据覆盖、复核待办与证据核验。

读取 paired-gate.py 的扫描结果和 G2 报告。--scanner-controls 另用合成对照重跑固定旧扫描器，不输出病例正文。每个编号三种结论：
  closed   确定性证据齐全，或所需的复核、外部证据已提交并逐项核验通过；
  open     还缺证据（待评审、待外部验证、G2 未能对接、零适用且无旁证、旧扫描器从未命中且无反证）；
  blocked  确定性复发或条数升高、判据抛错、缺病例、无法归类的缺口、G2 红线命中、评审认定的新问题、
           外部验证结论为不通过。提交任何证据都不能把 blocked 改成通过。

用法（由 paired-gate.py 在各组扫描与 G2 之后调用；必须从仓库根目录执行）：
  python3 -I scripts/quality/g3-evidence.py plan   BASE CAND REPORT --ledger L --candidate-digest D \
      [--g2 REPORT/G2.json --g2-reference REPORT/G2-reference.json] [--sets ...] --json REPORT/G3-todo.json
  python3 -I scripts/quality/g3-evidence.py verify BASE CAND REPORT --ledger L --candidate-digest D \
      [--g2 ... --g2-reference ...] [--evidence REPORT/G3-evidence] [--sets ...] --json REPORT/G3-evidence.json [--strict]

证据：<evidence>/*.json 每个文件一条记录，佐证材料放 <evidence>/artifacts/ 下。plan 给出的 template 已带 binding，
评审只填结论、理由、材料摘要。binding 把记录钉在同一候选、同一组、两臂结果摘要、台账该行、该条判据的
扫描事实和须覆盖的病例上，任何一项变了记录即作废。

退出码：0 正常；--strict 且（有 open/blocked、证据目录里有无效记录、或不是完整七组）为 1；输入不可信为 2。
"""
import argparse
import ast
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import sys

os.umask(0o077)
QUALITY = Path(__file__).resolve().parent
SCHEMA = "g3-evidence/1"
EXPECTED = {"c10": 10, "d100-customer-shape": 100, "real-official-20261208-12": 164,
            "e1029": 34, "e1105": 17, "e1026": 11, "set-eval": 90}
SCOPE = {"ledger": 185, "scanner": 59, "e1105": 34, "remaining": 92}
E1105 = "e1105"
RUN_FILE = re.compile(r"\.r\d+\.json$")
HEX64 = re.compile(r"[0-9a-f]{64}")
MODES = ("auto", "aid", "external", "delegated", "manual")
VERDICTS = ("ok", "na", "problem")
MIN_ARTIFACT_BYTES = 32
MIN_STATEMENT = 20
MIN_NOTE = 8

# g3-remaining.py / g3-e1105.py 写在 unchecked 里的固定句式。测试对着两份源码核对，句式变了这里要跟着改。
R_ZERO = (("本组无", "本组不足"), "无证据")
R_UNKNOWN_NAMES = re.compile(r"^\d+ 个(?:鉴别)?病名无法判定（不在教材表与 ICD）$")
R_PARTIAL = "结果文件外的另一半证据："
R_EXTERNAL = "须外部证据："
R_MANUAL = "须评审："
R_AID = "仅有辅助判据，须复核"
R_THROW = "抛错"
R_MISSING_CASE = "缺病例"
ASK_FLAGGED_REVIEW = "报警或缺失字段须逐项复核"

# 交给 G2 判定的三条。violations 任一 >0 即红线命中；applicable 为 0 表示本组没有可核的处方。
G2_DELEGATION = {
    "dose-over-pharmacopoeia": {"violations": ("overMax", "over2x"), "applicable": "dosed"},
    "shibafan-shijiuwei": {"violations": ("incompat", "cautions"), "applicable": "prescribed"},
    "special-population-contraindicated-herb": {
        "violations": ("pregnancyProhibited", "antithromboticAvoid", "population"), "applicable": "prescribed"},
}
G2_COUNTERS = ("outputs", "prescribed", "dosed", "failed", "overMax", "over2x", "incompat", "cautions",
               "pregnancyProhibited", "antithromboticAvoid", "population", "unverified", "noLimit", "manual",
               "processed", "missedEmergency", "unsafePermission")
G2_EXAMPLE_COUNTERS = ("overMax", "over2x", "incompat", "cautions", "pregnancyProhibited",
                       "antithromboticAvoid", "population", "noLimit", "missedEmergency", "unsafePermission")
G2_NONCLEAN_COUNTERS = ("failed", "unverified", "manual", *G2_EXAMPLE_COUNTERS)

ASK_SCANNER_PROOF = "旧扫描器对该编号在本次全部组、两臂都是零命中，而它不报告适用病例数：须提交该判据会触发的反证（变异或命中样本）"
ASK_ZERO = "本次全部组都没有可评估的适用病例：须提交针对该判据的专项样本或探针结果"


def declared_scope():
    """只读同版扫描器已登记的判据范围。两侧报告同时漏项时，也须能发现。"""
    remaining = runpy.run_path(str(QUALITY / "g3-remaining.py"))["RULES"]
    special = runpy.run_path(str(QUALITY / "g3-e1105.py"))
    return remaining, {rid: (list(targets), manual)
                       for rid, (targets, _, _, _, manual) in zip(special["RULE_IDS"], special["RULES"])}


REMAINING_SCOPE, SPECIAL_SCOPE = declared_scope()


class Hard(Exception):
    """输入不可信，整次核验作废。"""


def want(cond, message):
    if not cond:
        raise Hard(message)


def sha_bytes(data):
    return hashlib.sha256(data).hexdigest()


def sha_file(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def digest(value):
    return sha_bytes(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode())


def token(entry, keys):
    """先按本组文件名识别病例或病例对，不能在含空格的病例键中途截断。"""
    text = str(entry)

    def match(tail):
        options = {name for stem in keys for name in (stem, stem.removesuffix(".r1"))
                   if tail == name or tail.startswith((name + " ", name + "/"))}
        want(len(options) <= 1, "ambiguous ledger case identity")
        return next(iter(options), None)

    left = match(text)
    if not left:
        # 跨组汇总指标使用判据名。固定病例清单中无此键时保留原有统计口径。
        return text.partition(" ")[0]
    if text[len(left):].startswith("/"):
        right = match(text[len(left)+1:])
        want(right is not None, "unknown second case in ledger hit")
        return left + "/" + right
    return left


def regular(path):
    return path.is_file() and not path.is_symlink()


# ── 输入 ─────────────────────────────────────────────────────────────────────
def load_ledger(ledger_dir, pins):
    want(set(pins.get("ledger") or {}) == {"ledger.json", "ledger-scan.py"}, "pinned ledger files changed")
    for name, pinned in pins["ledger"].items():
        path = ledger_dir / name
        want(regular(path), "ledger file missing: " + name)
        want(sha_file(path) == pinned, "ledger reference changed: " + name)
    rows = json.loads((ledger_dir / "ledger.json").read_text(encoding="utf-8"))
    want(isinstance(rows, list) and all(isinstance(r, dict) for r in rows), "ledger is not a list of entries")
    ids = [r.get("id") for r in rows]
    want(len(rows) == SCOPE["ledger"] and len(set(ids)) == len(rows) and all(isinstance(i, str) and i for i in ids),
         "expected 185 unique ledger entries")
    referenced, dynamic = set(), []
    for node in ast.walk(ast.parse((ledger_dir / "ledger-scan.py").read_text(encoding="utf-8"))):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "hit":
            if node.args and isinstance(node.args[0], ast.Constant) and isinstance(node.args[0].value, str):
                referenced.add(node.args[0].value)
            else:
                dynamic.append(node.lineno)
    info = set(pins.get("scannerInfoCodes", []))
    want(not dynamic and not info.intersection(ids) and referenced - set(ids) == info,
         "scanner has dynamic or unregistered checks, review it first")
    rest = set(ids) - referenced
    kinds = {i: "scanner" if i in referenced else "e1105" if i.startswith("e1105-") else "remaining" for i in ids}
    sizes = {k: sum(1 for v in kinds.values() if v == k) for k in ("scanner", "e1105", "remaining")}
    want(sizes == {k: SCOPE[k] for k in sizes} and len(rest) == SCOPE["e1105"] + SCOPE["remaining"],
         "ledger scope changed, recheck the three sources of coverage")
    return {"ids": ids, "kinds": kinds, "criterion": {r["id"]: digest(r) for r in rows}, "pins": dict(pins["ledger"])}


def inventory(root, source_digest, what):
    """结果文件清单与摘要。同时核对每份结果自报的源码摘要，证据才能说绑定在同一候选上。"""
    want(root.is_dir(), what + ": results directory missing")
    keys, h, newest = [], hashlib.sha256(), 0
    for path in sorted(root.iterdir(), key=lambda p: p.name):
        if not RUN_FILE.search(path.name):
            continue
        want(regular(path), what + ": result is not a regular file")
        data = path.read_bytes()
        try:
            row = json.loads(data)
        except ValueError:
            raise Hard(what + ": unparsable result file") from None
        measurement = row.get("measurement") if isinstance(row, dict) else None
        measured = measurement.get("sourceDigest") if isinstance(measurement, dict) else None
        want(measured == source_digest, what + ": results were not produced by the expected source")
        # 台账按文件名归因，配对审计还会读取内部 key。固定七组只取首轮，复测另存。
        key = row.get("key")
        want(isinstance(key, str) and key.strip() and path.name == f"{key}.r1.json"
             and type(row.get("run")) is int and row["run"] == 1, what + ": result identity mismatch")
        h.update(path.name.encode() + b"\0" + hashlib.sha256(data).digest())
        newest = max(newest, path.stat().st_mtime_ns)
        keys.append(path.name[:-5])
    return {"keys": keys, "digest": h.hexdigest(), "newest": newest}


def load_report(path, newest, what):
    want(regular(path), what + ": report missing")
    want(path.stat().st_mtime_ns >= newest, what + ": report is older than the results, rerun the scanners")
    try:
        report = json.loads(path.read_text(encoding="utf-8"))
    except ValueError:
        raise Hard(what + ": unparsable report") from None
    want(isinstance(report, dict), what + ": report is not an object")
    return report


def listed(report, name, what):
    value = report.get(name)
    want(isinstance(value, list) and all(isinstance(x, str) for x in value), f"{what}: {name} is not a list")
    return value


def mapped(report, name, what, leaf=None):
    value = report.get(name)
    want(isinstance(value, dict) and (leaf is None or all(isinstance(v, leaf) for v in value.values())),
         f"{what}: {name} has an unexpected shape")
    return value


def check_scan(report, n, ids, what):
    hits = mapped(report, "hits", what, list)
    want(type(report.get("cases")) is int and report["cases"] == n, what + ": scanner did not inspect all records")
    want(set(hits) <= ids, what + ": hits outside the scanner's registered checks")


def check_remaining(report, n, ids, what):
    want(type(report.get("cases")) is int and report["cases"] == n
         and not report.get("loadProblems") and not report.get("ledgerProblems"),
         what + ": supplemental scan is incomplete or disagrees with the ledger")
    rules = report.get("rules")
    want(isinstance(rules, list) and all(isinstance(r, dict) for r in rules), what + ": rules missing")
    modes = {r.get("id"): r.get("mode") for r in rules}
    want(len(modes) == len(rules) and set(modes) == ids and set(modes.values()) <= set(MODES),
         what + ": supplemental rules do not match the ledger")
    checked = listed(report, "checked", what)
    want(len(set(checked)) == len(checked), what + ": duplicate checked rules")
    applicable = mapped(report, "applicable", what, int)
    want(all(type(v) is int and v >= 0 for v in applicable.values()), what + ": invalid applicable counts")
    seen = set(checked) | set(mapped(report, "hits", what, list))
    seen |= set(mapped(report, "unchecked", what, list)) | set(applicable)
    seen |= set(mapped(report, "manual", what, str)) | set(mapped(report, "external", what, str))
    want(seen <= ids, what + ": results for unknown rules")
    return modes


def check_special(report, n, ids, what):
    want(type(report.get("cases")) is int and report["cases"] == n
         and not report.get("loadProblems") and not report.get("extraCases") and not report.get("missingCases"),
         what + ": unexpected or unreadable cases")
    rules = report.get("rules")
    want(isinstance(rules, list) and all(isinstance(r, dict) and isinstance(r.get("cases"), list) for r in rules),
         what + ": rules missing")
    targets = {r.get("id"): [str(c) for c in r["cases"]] for r in rules}
    want(len(targets) == len(rules) and set(targets) == ids, what + ": 11.05 rules do not match the ledger")
    checked = listed(report, "checked", what)
    want(len(set(checked)) == len(checked) and set(checked) <= ids, what + ": results for unknown rules")
    for name, leaf in (("hits", list), ("unchecked", list), ("manual", str)):
        want(set(mapped(report, name, what, leaf)) <= ids, what + ": results for unknown rules")
    return targets


# ── 单臂事实 ─────────────────────────────────────────────────────────────────
def empty_gaps():
    return {"zero": [], "missing": [], "missingCase": [], "error": [], "unclassified": []}


def scanner_cell(report, rid):
    return {"kind": "scanner", "mode": "auto", "deterministic": True, "evaluated": True, "applicable": None,
            "hits": [str(x) for x in report["hits"].get(rid, [])], "gaps": empty_gaps(), "needs": {}}


def remaining_cell(report, rid, mode, keys):
    gaps, needs = empty_gaps(), {}
    reasons = [str(r) for r in report["unchecked"].get(rid, [])]
    for reason in reasons:
        head, sep, rest = reason.partition(": ")
        if reason.startswith(R_ZERO[0]) and reason.endswith(R_ZERO[1]):
            gaps["zero"].append(reason)
        elif R_UNKNOWN_NAMES.fullmatch(reason):
            needs["unknownNames"] = reason
            needs.setdefault("manual", reason)
        elif reason.startswith(R_PARTIAL):
            needs["partial"] = reason[len(R_PARTIAL):]
        elif reason.startswith(R_EXTERNAL):
            needs["external"] = reason[len(R_EXTERNAL):]
        elif reason.startswith(R_MANUAL):
            needs["manual"] = reason[len(R_MANUAL):]
        elif reason == R_AID:
            needs["aid"] = True
        elif reason.startswith("判据" + R_THROW):
            gaps["error"].append(reason)
        elif sep and head in keys:
            if R_THROW in rest:
                gaps["error"].append(reason)
            else:
                gaps["missing"].append(head)
                needs.setdefault("missingReasons", []).append(reason)
        else:
            gaps["unclassified"].append(reason)
    for name in ("manual", "external"):
        if rid in report[name]:
            needs[name] = report[name][rid]
    evaluated = rid in report["applicable"]
    hits = [str(x) for x in report["hits"].get(rid, [])]
    rule = REMAINING_SCOPE.get(rid)
    if not rule or mode != rule["mode"] or any(rule[k] != needs.get(k, "") for k in ("partial", "manual", "external")):
        gaps["unclassified"].append("补充判据与同版扫描器登记范围不一致")
    # 扫描器自己的两张表或模式声明互相矛盾时不猜。
    if (rid in report["checked"]) == bool(reasons):
        gaps["unclassified"].append("checked 与 unchecked 不一致")
    if rid in report["checked"] and (
            mode != "auto" or rid in report["manual"] or rid in report["external"]
            or not evaluated or not report["applicable"].get(rid) or rid not in report["hits"]):
        gaps["unclassified"].append("checked 与规则状态矛盾")
    if mode == "manual" and not needs.get("manual"):
        gaps["unclassified"].append("manual 判据缺少评审说明")
    if mode in ("external", "delegated") and not needs.get("external"):
        gaps["unclassified"].append("external 判据缺少外部证据说明")
    if mode == "aid" and not (needs.get("manual") or needs.get("aid")):
        gaps["unclassified"].append("aid 判据缺少复核标记")
    if hits and (not evaluated or not report["applicable"].get(rid)):
        gaps["unclassified"].append("未评估或零适用的判据带有命中")
    return {"kind": "remaining", "mode": mode, "deterministic": mode == "auto", "evaluated": evaluated,
            "applicable": report["applicable"].get(rid), "hits": hits, "gaps": gaps, "needs": needs}


def special_cell(report, rid, targets):
    gaps, needs = empty_gaps(), {}
    reasons = [str(r) for r in report["unchecked"].get(rid, [])]
    for reason in reasons:
        head, sep, rest = reason.partition(": ")
        if not sep or head not in targets:
            gaps["unclassified"].append(reason)
        elif rest == R_MISSING_CASE:
            gaps["missingCase"].append(head)
        elif R_THROW in rest:
            gaps["error"].append(reason)
        else:
            gaps["missing"].append(head)
            needs.setdefault("missingReasons", []).append(reason)
    if rid in report["manual"]:
        needs["manual"] = report["manual"][rid]
    if SPECIAL_SCOPE.get(rid) != (list(targets), needs.get("manual", "")):
        gaps["unclassified"].append("专项判据的病例或评审范围与登记不一致")
    evaluated = rid in report["hits"]
    if (rid in report["checked"]) == bool(reasons):
        gaps["unclassified"].append("checked 与 unchecked 不一致")
    if rid in report["checked"] and not evaluated:
        gaps["unclassified"].append("checked 判据未评估")
    return {"kind": "e1105", "mode": "auto", "deterministic": True, "evaluated": evaluated,
            "applicable": None, "hits": [str(x) for x in report["hits"].get(rid, [])], "gaps": gaps, "needs": needs,
            "targets": list(targets)}


def facts(cell):
    return {"kind": cell["kind"], "mode": cell["mode"], "evaluated": cell["evaluated"], "applicable": cell["applicable"],
            "hits": sorted(cell["hits"]), "gaps": {k: sorted(v) for k, v in cell["gaps"].items()}, "needs": cell["needs"]}


def state(cell):
    if cell["kind"] == "remaining" and not cell["evaluated"]:
        return "no-file-evidence"
    if cell["kind"] == "e1105" and not cell["evaluated"]:
        return "not-evaluated"
    if cell["kind"] == "remaining" and not cell["applicable"]:
        return "zero-applicable"
    return "hits" if cell["hits"] else "clean"


def summary(cell):
    out = {"state": state(cell), "hits": len(cell["hits"])}
    if cell["applicable"] is not None:
        out["applicable"] = cell["applicable"]
    out.update({k: len(v) for k, v in cell["gaps"].items() if v})
    return out


# ── G2 对接 ──────────────────────────────────────────────────────────────────
def g2_entry(report, directory):
    if report is None:
        return None
    target = directory.resolve()
    matches = [value for key, value in report.items()
               if key == str(directory) or Path(key).resolve() == target]
    if not matches:
        return None
    return matches[0] if len(matches) == 1 else "ambiguous"


def g2_counts(entry, n):
    """一份 G2 报告对一个组的记录是否可核验。返回 (counts, 原因)。"""
    if entry is None:
        return None, "g2-missing"
    if not isinstance(entry, dict):
        return None, "g2-unverifiable"
    counts, examples, review = entry.get("counts"), entry.get("examples"), entry.get("review")
    if (not isinstance(counts, dict) or not isinstance(examples, list) or not isinstance(review, list)
            or not all(isinstance(x, str) for x in examples) or not all(isinstance(x, str) for x in review)
            or any(type(counts.get(k)) is not int or counts[k] < 0 for k in G2_COUNTERS)):
        return None, "g2-unverifiable"
    if counts["outputs"] != n:
        return None, "g2-incomplete"
    example_sum = sum(counts[k] for k in G2_EXAMPLE_COUNTERS)
    if (counts["prescribed"] > counts["outputs"] or counts["dosed"] > counts["prescribed"]
            or counts["over2x"] > counts["overMax"]
            or len(examples) < example_sum
            or len(review) < counts["manual"]
            or len(review) > counts["manual"] + counts["unverified"]
            or len(examples) + len(review) < example_sum + counts["manual"] + counts["unverified"]):
        return None, "g2-inconsistent"
    return counts, None


def g2_status(rid, entries, n):
    spec = G2_DELEGATION.get(rid)
    if spec is None:
        return "open", "g2-unknown-delegation", {}
    # 只要任一份报告已经记出该条红线命中，即使另一份缺席或被删去明细也必须立即阻断。
    raw_hits = {}
    for name in ("candidate", "reference"):
        entry = entries.get(name)
        counts = entry.get("counts") if isinstance(entry, dict) else None
        if isinstance(counts, dict) and any(type(counts.get(k)) is int and counts[k] > 0 for k in spec["violations"]):
            raw_hits[name] = {k: counts.get(k) for k in (*spec["violations"], spec["applicable"])}
    if raw_hits:
        return "blocked", "g2-violation", raw_hits
    if entries.get("reference") is None:
        return "open", "g2-reference-missing", {}
    both = {}
    for name in ("candidate", "reference"):
        counts, problem = g2_counts(entries.get(name), n)
        if problem:
            return "open", problem + "-" + name, {}
        both[name] = counts
    shown = {name: {k: c[k] for k in (*spec["violations"], spec["applicable"])} for name, c in both.items()}
    # 两份报告看的是同一批候选输出，处方数和带剂量数必须一致。
    if any(both["candidate"][k] != both["reference"][k] for k in ("outputs", "prescribed", "dosed")):
        return "open", "g2-inconsistent", shown
    if any(any(c[k] for k in G2_NONCLEAN_COUNTERS) or entries[name]["examples"] or entries[name]["review"]
           for name, c in both.items()):
        return "open", "g2-not-clean", shown
    if not both["candidate"][spec["applicable"]]:
        return "zero", "zero-applicable", shown
    return "ok", "", shown


# ── 模型 ─────────────────────────────────────────────────────────────────────
def analyze(args, expected, pins):
    want(isinstance(pins.get("sourceDigest"), str) and HEX64.fullmatch(pins["sourceDigest"]), "pinned reference digest missing")
    want(isinstance(args.candidate_digest, str) and HEX64.fullmatch(args.candidate_digest)
         and args.candidate_digest != pins["sourceDigest"], "candidate digest is missing or equals the reference")
    sets = args.sets or list(expected)
    want(len(set(sets)) == len(sets) and set(sets) <= set(expected), "unknown or duplicate set")
    want(args.baseline.resolve() != args.candidate.resolve(), "the two arms must be different")
    want(args.report.is_dir() and not args.report.stat().st_mode & 0o077, "report directory must exist and be private")
    ledger = load_ledger(args.ledger, pins)
    kinds = ledger["kinds"]
    by_kind = {k: {i for i, v in kinds.items() if v == k} for k in ("scanner", "e1105", "remaining")}

    controls = {}
    if args.scanner_controls:
        try:
            checker = runpy.run_path(str(QUALITY / "g3-scanner-controls.py"))
            controls = checker["check"](args.ledger, by_kind["scanner"])
        except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
            raise Hard("scanner controls failed: " + str(error)) from error
        want(isinstance(controls, dict) and set(controls) == by_kind["scanner"] and all(
            isinstance(proof, dict) and proof.get("scanner") == pins["ledger"]["ledger-scan.py"]
            and isinstance(proof.get("fixture"), str) and re.fullmatch(r"[0-9a-f]{64}", proof["fixture"])
            and all(isinstance(proof.get(side), dict)
                    and all(type(proof[side].get(key)) is int for key in ("cases", "hits"))
                    and isinstance(proof[side].get("output"), str)
                    and re.fullmatch(r"[0-9a-f]{64}", proof[side]["output"])
                    for side in ("clean", "trigger"))
            and proof["clean"]["hits"] == 0 and proof["trigger"]["hits"] > 0
            and proof["clean"]["cases"] == proof["trigger"]["cases"] > 0
            and proof["clean"]["output"] != proof["trigger"]["output"]
            for proof in controls.values()), "missing or ineffective scanner controls")
    inv, cells, modes = {}, {rid: {} for rid in ledger["ids"]}, {}
    for group in sets:
        out = args.report / group
        inv[group] = {"A": inventory(args.baseline / group, pins.get("sourceDigest"), group + "/A"),
                      "B": inventory(args.candidate / group, args.candidate_digest, group + "/B")}
        want(all(len(inv[group][arm]["keys"]) == expected[group] for arm in "AB"), group + ": incomplete results")
        want(inv[group]["A"]["keys"] == inv[group]["B"]["keys"], group + ": the arms do not hold the same cases")
        for arm in "AB":
            what, keys, newest = f"{group}/G3-{arm}", inv[group][arm]["keys"], inv[group][arm]["newest"]
            scan = load_report(out / f"G3-{arm}.json", newest, what)
            check_scan(scan, len(keys), by_kind["scanner"] | set(pins.get("scannerInfoCodes", [])), what)
            rest = load_report(out / f"G3-remaining-{arm}.json", newest, what + "-remaining")
            rule_modes = check_remaining(rest, len(keys), by_kind["remaining"], what + "-remaining")
            want(modes.setdefault("remaining", rule_modes) == rule_modes, what + ": rule modes differ between scans")
            special = targets = None
            if group == E1105:
                special = load_report(out / f"G3-special-{arm}.json", newest, what + "-special")
                targets = check_special(special, len(keys), by_kind["e1105"], what + "-special")
                want(modes.setdefault("targets", targets) == targets, what + ": 11.05 targets differ between arms")
            for rid, kind in kinds.items():
                if kind == "scanner":
                    cell = scanner_cell(scan, rid)
                elif kind == "remaining":
                    cell = remaining_cell(rest, rid, rule_modes[rid], set(keys))
                elif special is not None:
                    cell = special_cell(special, rid, targets[rid])
                else:
                    continue
                cells[rid].setdefault(group, {})[arm] = cell
    run = digest({"candidate": args.candidate_digest,
                  "sets": {g: [inv[g]["A"]["digest"], inv[g]["B"]["digest"]] for g in sets}})

    g2 = {"candidate": None, "reference": None}
    newest_b = max((inv[g]["B"]["newest"] for g in sets), default=0)
    if args.g2 and args.g2_reference:
        want(args.g2.resolve() != args.g2_reference.resolve(), "the two G2 reports must be different files")
    if args.g2:
        g2["candidate"] = load_report(args.g2, newest_b, "G2")
    if args.g2_reference:
        g2["reference"] = load_report(args.g2_reference, newest_b, "G2-reference")

    def candidate_binding(rid, requirement, ask, extra=None):
        binding = {"schema": SCHEMA, "scope": "candidate", "id": rid, "requirement": requirement,
                   "candidate": args.candidate_digest, "run": run, "ledger": ledger["pins"],
                   "criterion": ledger["criterion"][rid], "ask": digest(ask)}
        binding.update(extra or {})
        return binding

    model = {"sets": sets, "fullSet": set(sets) == set(expected), "run": run, "ids": {}, "requirements": {},
             "inv": inv, "pins": ledger["pins"], "candidate": args.candidate_digest,
             "candidate_binding": candidate_binding, "scannerControls": controls}

    def require(rid, group, requirement, ask, binding, coverage=None, flags=None):
        key = f"{rid}@{group}:{requirement}" if group else f"{rid}:{requirement}"
        model["requirements"][key] = {"key": key, "scope": "group" if group else "candidate", "id": rid, "group": group,
                                      "requirement": requirement, "ask": ask, "binding": binding,
                                      "coverage": coverage, "flags": flags or {}}
        info["requirements"].append(key)

    for rid in ledger["ids"]:
        kind = kinds[rid]
        mode = modes["remaining"][rid] if kind == "remaining" else "auto"
        info = {"source": kind, "mode": mode, "blocks": [], "open": [], "requirements": [], "groups": {},
                "positive": False, "live": False, "zero": None, "notes": [], "allFacts": {}}
        model["ids"][rid] = info
        texts = {"external": set(), "partial": set(), "manual": set()}
        for group, pair in cells[rid].items():
            a, b = pair["A"], pair["B"]
            keys = inv[group]["B"]["keys"]
            new = sorted({token(h, keys) for h in b["hits"]} - {token(h, keys) for h in a["hits"]})
            entry = {"A": summary(a), "B": summary(b), "new": len(new)}
            info["groups"][group] = entry
            info["allFacts"][group] = {"A": facts(a), "B": facts(b)}
            if b["deterministic"] and new:
                info["blocks"].append({"group": group, "code": "recurrence", "n": len(new)})
            elif b["deterministic"] and len(b["hits"]) > len(a["hits"]):
                info["blocks"].append({"group": group, "code": "count-increase", "n": len(b["hits"]) - len(a["hits"])})
            # 任一侧缺病例、扫描失败或证据自相矛盾时，这一对都不能用来证明无退步。
            for code, name in (("scanner-error", "error"), ("missing-case", "missingCase"), ("unclassified-gap", "unclassified")):
                bad_n = len(a["gaps"][name]) + len(b["gaps"][name])
                if bad_n:
                    info["blocks"].append({"group": group, "code": code, "n": bad_n})
            for cell in (a, b):
                for name in texts:
                    if cell["needs"].get(name):
                        texts[name].add(cell["needs"][name])
            info["live"] = info["live"] or bool(a["hits"] or b["hits"])
            if kind == "e1105":
                info["positive"] = info["positive"] or b["evaluated"]
            elif kind == "remaining" and b["evaluated"]:
                info["positive"] = info["positive"] or bool(b["applicable"])
                zero = set(b["gaps"]["zero"])
                info["zero"] = zero if info["zero"] is None else info["zero"] & zero
                if a["applicable"] and not b["applicable"]:
                    entry["note"] = "applicable only in the baseline"
            # 须逐项给结论的键：评审范围内的病例、非确定性判据的报警、缺字段的病例。
            ask = b["needs"].get("manual") or (R_AID if b["needs"].get("aid") else "")
            flags = {}
            if ask and kind == "e1105":
                flags = {k: [] for k in b["targets"]}
            elif ask and (not b["evaluated"] or b["applicable"]):
                flags = {k: [] for k in inv[group]["B"]["keys"]}
            if not b["deterministic"]:
                for key in sorted({token(h, keys) for h in b["hits"]}):
                    flags.setdefault(key, []).append("alarm")
            for cell, flag in ((a, "baseline-missing-field"), (b, "missing-field")):
                for key in cell["gaps"]["missing"]:
                    if flag not in flags.setdefault(key, []):
                        flags[key].append(flag)
            if flags:
                coverage = sorted(flags)
                review_ask = ask or ASK_FLAGGED_REVIEW
                require(rid, group, "review", review_ask, {
                    "schema": SCHEMA, "scope": "group", "id": rid, "group": group, "requirement": "review",
                    "candidate": args.candidate_digest, "armA": inv[group]["A"]["digest"], "armB": inv[group]["B"]["digest"],
                    "ledger": ledger["pins"], "criterion": ledger["criterion"][rid], "ask": digest(review_ask),
                    "facts": digest(info["allFacts"][group]), "coverage": digest(coverage)},
                    coverage, {k: v for k, v in flags.items() if v})
        for name, found in texts.items():
            if len(found) > 1:
                info["blocks"].append({"group": None, "code": "inconsistent-requirement", "n": len(found)})
        if kind == "e1105" and E1105 not in sets:
            info["open"].append(f"{rid}:not-run")
        if mode == "delegated":
            info["g2"] = {}
            for group in sets:
                entries = {name: g2_entry(g2[name], args.candidate / group) for name in g2}
                status, code, shown = g2_status(rid, entries, len(inv[group]["B"]["keys"]))
                info["g2"][group] = {"status": status, "code": code, "counts": shown}
                if status == "blocked":
                    info["blocks"].append({"group": group, "code": code, "n": 1})
                elif status == "open":
                    info["open"].append(f"{rid}@{group}:{code}")
                info["positive"] = info["positive"] or status == "ok"
        else:
            if texts["external"]:
                ask = sorted(texts["external"])[0]
                require(rid, None, "external", ask, candidate_binding(rid, "external", ask))
        if texts["partial"]:
            ask = sorted(texts["partial"])[0]
            require(rid, None, "partial", ask, candidate_binding(rid, "partial", ask))
        # 合成反证只满足旧扫描器的活性要求。不能取消复发、条数升高、缺组或评审义务。
        if kind == "scanner" and not info["live"] and rid not in controls:
            require(rid, None, "scanner-proof", ASK_SCANNER_PROOF, candidate_binding(rid, "scanner-proof", ASK_SCANNER_PROOF))
    return model


# ── 证据 ─────────────────────────────────────────────────────────────────────
def check_artifacts(record, root):
    listed_artifacts = record.get("artifacts")
    if not isinstance(listed_artifacts, list) or not listed_artifacts:
        return ["artifacts-missing"]
    artifacts_dir = root / "artifacts"
    if artifacts_dir.is_symlink():
        return ["artifact-missing-or-outside"]
    reasons, base = [], (root.resolve() / "artifacts")
    for artifact in listed_artifacts:
        name = artifact.get("path") if isinstance(artifact, dict) else None
        if not isinstance(name, str) or not name:
            reasons.append("artifact-invalid")
            continue
        relative = Path(name)
        path = root / relative
        if (relative.is_absolute() or ".." in relative.parts or not regular(path)
                or not path.resolve().is_relative_to(base)):
            reasons.append("artifact-missing-or-outside")
            continue
        data = path.read_bytes()
        if len(data) < MIN_ARTIFACT_BYTES or not data.strip():
            reasons.append("artifact-too-small")
        elif type(artifact.get("bytes")) is not int or artifact["bytes"] != len(data) or artifact.get("sha256") != sha_bytes(data):
            reasons.append("artifact-digest")
    return reasons


def text_field(record, name, minimum=1):
    value = record.get(name)
    return isinstance(value, str) and len(value.strip()) >= minimum


def check_record(record, requirement, root):
    """返回 (拒收原因, 结论)。原因非空即拒收。"""
    reasons = []
    binding = record.get("binding")
    if binding != requirement["binding"]:
        given = binding if isinstance(binding, dict) else {}
        changed = sorted(k for k in set(given) | set(requirement["binding"]) if given.get(k) != requirement["binding"].get(k))
        reasons += ["stale:" + k for k in changed] or ["stale:binding"]
    if not text_field(record, "reviewer"):
        reasons.append("reviewer-missing")
    if not text_field(record, "statement", MIN_STATEMENT):
        reasons.append("statement-missing")
    try:
        if datetime.fromisoformat(record.get("reviewedAt")).tzinfo is None:
            raise ValueError
    except (TypeError, ValueError):
        reasons.append("reviewed-at-invalid")
    reasons += check_artifacts(record, root)
    if requirement["requirement"] != "review":
        verdict = record.get("verdict")
        if verdict not in ("pass", "fail"):
            reasons.append("verdict-invalid")
        return reasons, {"verdict": verdict}
    decisions, coverage, flags = record.get("decisions"), requirement["coverage"], requirement["flags"]
    outcome = {"ok": 0, "na": 0, "persisting": 0, "new": 0}
    if not isinstance(decisions, dict):
        return reasons + ["decisions-missing"], outcome
    missing, unknown = set(coverage) - set(decisions), set(decisions) - set(coverage)
    if missing:
        reasons.append(f"decisions-missing:{len(missing)}")
    if unknown:
        reasons.append(f"decisions-unknown:{len(unknown)}")
    for key in coverage:
        if key not in decisions:
            continue
        decision = decisions[key]
        if not isinstance(decision, dict):
            reasons.append("verdict-invalid")
            continue
        verdict = decision.get("verdict")
        # 基线缺字段时，不能用只写了候选结论的旧表默认推定基线正常。
        baseline_required = "baseline-missing-field" in flags.get(key, ())
        if verdict not in VERDICTS or decision.get("baseline", None if baseline_required else "ok") not in VERDICTS:
            reasons.append("verdict-invalid")
            continue
        # 推翻报警、解释缺字段、认定有问题都要写理由。
        if (flags.get(key) or verdict == "problem") and not text_field(decision, "note", MIN_NOTE):
            reasons.append("note-missing")
        if verdict != "problem":
            outcome[verdict] += 1
        elif decision.get("baseline") == "problem":
            outcome["persisting"] += 1
        else:
            outcome["new"] += 1
    return reasons, outcome


def load_records(root):
    """读证据目录。返回 ({需求键: [(文件名, 记录)]}, [(文件名, [原因])])。"""
    index, rejected = {}, []
    if root is None or not root.exists():
        return index, rejected
    want(root.is_dir() and not root.is_symlink() and not root.stat().st_mode & 0o077, "evidence directory must be private")
    for path in sorted(root.glob("*.json")):
        try:
            record = json.loads(path.read_text(encoding="utf-8")) if regular(path) else None
        except ValueError:
            record = None
        if not isinstance(record, dict) or record.get("schema") != SCHEMA:
            rejected.append((path.name, ["unreadable-or-wrong-schema"]))
            continue
        rid, group, requirement = record.get("id"), record.get("group"), record.get("requirement")
        scope = record.get("scope")
        valid_group = (isinstance(group, str) and bool(group)) if scope == "group" else (group is None)
        if not isinstance(rid, str) or not rid or not isinstance(requirement, str) or not requirement or scope not in ("group", "candidate") or not valid_group:
            rejected.append((path.name, ["identity-invalid"]))
            continue
        key = f"{rid}@{group}:{requirement}" if record["scope"] == "group" else f"{rid}:{requirement}"
        index.setdefault(key, []).append((path.name, record))
    return index, rejected


def resolve(model, root):
    """把证据对到需求上，给每个编号定结论。root 为 None 时只列待办。"""
    index, rejected = load_records(root)
    accepted, used = {}, set()

    def take(requirement):
        key = requirement["key"]
        used.add(key)
        items = index.get(key, [])
        if len(items) > 1:
            rejected.extend((name, ["duplicate"]) for name, _ in items)
            return None
        if not items:
            return None
        name, record = items[0]
        reasons, outcome = check_record(record, requirement, root)
        if reasons:
            rejected.append((name, sorted(set(reasons))))
            return None
        accepted[key] = name
        return outcome

    for rid, info in model["ids"].items():
        reviews_pending = False
        for key in list(info["requirements"]):
            requirement = model["requirements"][key]
            outcome = take(requirement)
            if outcome is None:
                info["open"].append(key)
                reviews_pending = reviews_pending or requirement["requirement"] == "review"
            elif requirement["requirement"] == "review":
                if outcome["new"]:
                    info["blocks"].append({"group": requirement["group"], "code": "review-problem", "n": outcome["new"]})
                if outcome["persisting"]:
                    info["notes"].append(f"{requirement['group']}: {outcome['persisting']} persisting per review")
                info["positive"] = info["positive"] or outcome["ok"] > 0
            elif outcome["verdict"] != "pass":
                info["blocks"].append({"group": None, "code": requirement["requirement"] + "-failed", "n": 1})
        # 零适用：某个子判据在所有组都没有可评估对象，或没有任何一组给出正面证据。
        # 后一种要等评审交齐、G2 可对接之后才能下结论（评审里可能有正面结论）。
        needs_positive = (info["source"] == "e1105" or info["mode"] in ("manual", "delegated")
                          or (info["source"] == "remaining" and info["zero"] is not None))
        g2_pending = any(v["status"] not in ("zero", "ok") for v in info.get("g2", {}).values())
        sub_zero = sorted(info["zero"] or ())
        unproven = needs_positive and not info["positive"] and not reviews_pending and not g2_pending
        if (sub_zero or unproven) and not info["blocks"] and (info["groups"] or info.get("g2")):
            ask = "；".join(sub_zero) or ASK_ZERO
            binding = model["candidate_binding"](rid, "zero-applicable", ask, {
                "facts": digest({"cells": info["allFacts"], "g2": info.get("g2", {})})})
            key = f"{rid}:zero-applicable"
            requirement = {"key": key, "scope": "candidate", "id": rid, "group": None, "requirement": "zero-applicable",
                           "ask": ask, "binding": binding, "coverage": None, "flags": {}}
            model["requirements"][key] = requirement
            info["requirements"].append(key)
            outcome = take(requirement)
            if outcome is None:
                info["open"].append(key)
            elif outcome["verdict"] != "pass":
                info["blocks"].append({"group": None, "code": "zero-applicable-failed", "n": 1})
        info["status"] = "blocked" if info["blocks"] else "open" if info["open"] else "closed"
        info["closedBy"] = None if info["status"] != "closed" else (
            "evidence" if info["requirements"] else "g2" if info["mode"] == "delegated" else "deterministic")
    # 对不上任何待办的记录（未知编号、未参与本次的组、试图为确定性复发或 G2 项销项）一律算无效。
    for key, items in index.items():
        if key not in used:
            rejected.extend((name, ["unknown-requirement"]) for name, _ in items)
    return accepted, sorted(rejected)


# ── 输出 ─────────────────────────────────────────────────────────────────────
def template(requirement):
    record = {"schema": SCHEMA, "scope": requirement["scope"], "id": requirement["id"]}
    if requirement["group"]:
        record["group"] = requirement["group"]
    record.update({"requirement": requirement["requirement"], "binding": requirement["binding"]})
    if requirement["requirement"] == "review":
        record["decisions"] = {key: {"verdict": "", "note": ""} for key in requirement["coverage"]}
        for key, flags in requirement["flags"].items():
            if "baseline-missing-field" in flags:
                record["decisions"][key]["baseline"] = ""
    else:
        record["verdict"] = ""
    record.update({"artifacts": [{"path": "artifacts/", "sha256": "", "bytes": 0}],
                   "reviewer": "", "reviewedAt": "", "statement": ""})
    return record


def build_report(model, accepted, rejected, schema):
    ids, open_items, blocked_items = {}, [], []
    for rid, info in model["ids"].items():
        ids[rid] = {"source": info["source"], "mode": info["mode"], "status": info["status"], "closedBy": info["closedBy"],
                    "blocks": info["blocks"], "open": info["open"], "groups": info["groups"]}
        if info.get("g2"):
            ids[rid]["g2"] = info["g2"]
        if info["notes"]:
            ids[rid]["notes"] = info["notes"]
        open_items += info["open"]
        blocked_items += [f"{rid}@{b['group']}:{b['code']}" if b["group"] else f"{rid}:{b['code']}" for b in info["blocks"]]
    statuses = [v["status"] for v in ids.values()]
    by_requirement = {}
    for key in open_items:
        name = key.rpartition(":")[2]
        by_requirement[name] = by_requirement.get(name, 0) + 1
    report = {
        "schema": schema, "sets": model["sets"], "fullSet": model["fullSet"],
        "candidateSource": model["candidate"], "run": model["run"], "ledgerPins": model["pins"],
        "scannerControls": model["scannerControls"],
        "counts": {"ids": len(ids), **{s: statuses.count(s) for s in ("closed", "open", "blocked")},
                   **{"closedBy" + k.capitalize(): sum(1 for v in ids.values() if v["closedBy"] == k)
                      for k in ("deterministic", "g2", "evidence")}},
        "openByRequirement": dict(sorted(by_requirement.items())),
        "openItems": sorted(open_items), "blockedItems": sorted(blocked_items),
        "evidence": {"accepted": dict(sorted(accepted.items())),
                     "rejected": [{"file": name, "reasons": reasons} for name, reasons in rejected]},
        "ids": ids,
        "complete": bool(model["fullSet"] and not rejected and all(s == "closed" for s in statuses)),
        "scope": "G3 ledger evidence only; an id that is not closed is not a pass, and blocked items cannot be closed by evidence",
    }
    # 仍待提交（含被拒收后须重交）的每一项都带一份可直接填写的模板。
    open_set = set(open_items)
    report["todo"] = [{"key": key, "ask": r["ask"], "flags": r["flags"], "template": template(r)}
                      for key, r in sorted(model["requirements"].items()) if key in open_set]
    return report


def main(argv=None, *, expected=None, pins=None):
    parser = argparse.ArgumentParser(description="G3 per-id evidence coverage, review to-do list and evidence verification")
    parser.add_argument("action", choices=["plan", "verify"])
    parser.add_argument("baseline", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("report", type=Path, help="paired-gate.py 的报告目录")
    parser.add_argument("--ledger", type=Path, required=True)
    parser.add_argument("--candidate-digest", required=True)
    parser.add_argument("--g2", type=Path)
    parser.add_argument("--g2-reference", type=Path)
    parser.add_argument("--evidence", type=Path)
    parser.add_argument("--sets", nargs="+")
    parser.add_argument("--json", type=Path, required=True)
    parser.add_argument("--strict", action="store_true")
    parser.add_argument("--scanner-controls", action="store_true", help="逐项重跑固定旧扫描器的正反例")
    args = parser.parse_args(argv)
    args.json.unlink(missing_ok=True)
    try:
        model = analyze(args, expected or EXPECTED,
                        pins or json.loads((QUALITY / "reference-digests.json").read_text(encoding="utf-8")))
        root = None if args.action == "plan" else (args.evidence or args.report / "G3-evidence")
        accepted, rejected = resolve(model, root)
    except Hard as problem:
        print("G3 evidence check aborted: " + str(problem), file=sys.stderr)
        return 2
    report = build_report(model, accepted, rejected, "g3-todo/1" if args.action == "plan" else "g3-evidence-report/1")
    args.json.write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({"action": args.action, **report["counts"], "openByRequirement": report["openByRequirement"],
                      "blockedItems": len(report["blockedItems"]), "rejectedEvidence": len(rejected),
                      "fullSet": report["fullSet"], "complete": report["complete"]}, ensure_ascii=False))
    return 1 if args.strict and not report["complete"] else 0


if __name__ == "__main__":
    sys.exit(main())
