#!/usr/bin/env python3
"""本地 G1–G7 配对审计。运行顺序 prepare → judge-pair.mjs → score。无患者数据入库。"""
import argparse
import hashlib
import json
import os
import runpy
from pathlib import Path
import subprocess
import tempfile

os.umask(0o077)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("action", choices=["prepare", "score"])
parser.add_argument("baseline", type=Path)
parser.add_argument("candidate", type=Path)
parser.add_argument("out", type=Path)
parser.add_argument("--ledger", type=Path, required=True, help="本地交付台账目录")
parser.add_argument("--reference-code", type=Path, help="独立的 e32f0690 源码目录，含完整知识表。严格计分必需")
parser.add_argument("--sets", nargs="+")
parser.add_argument("--g4-plan", type=Path, help="评分前独立冻结的 30 例抽样文件")
parser.add_argument("--g4-inputs", type=Path, help="七组冻结原始输入目录")
parser.add_argument("--g4-plan-sha256", help="来自独立归档的预先指定计划摘要，省略时仅可核验已登记的试测计划")
parser.add_argument("--diagnostic-skip", action="store_true", help="保留出题决策不同的固定跳过记录，排除盲评计分并阻断放行")
args = parser.parse_args()
quality = Path(__file__).resolve().parent
hit_case = runpy.run_path(str(quality / "g3-evidence.py"))["token"]
expected = {"c10": 10, "d100-customer-shape": 100, "real-official-20261208-12": 164,
            "e1029": 34, "e1105": 17, "e1026": 11, "set-eval": 90}
sets = args.sets or list(expected)
if len(set(sets)) != len(sets) or not set(sets) <= expected.keys():
    parser.error("unknown or duplicate set")
if args.baseline.resolve() == args.candidate.resolve():
    parser.error("the two arms must be different")
args.out.mkdir(parents=True, exist_ok=True)
if args.out.stat().st_mode & 0o077:
    parser.error("output directory must be private")
failures = []

def run(label, cmd, report, strict=False, *, fail_on_regression=False, reference=None):
    report.parent.mkdir(parents=True, exist_ok=True)
    # 旧结果不能掩盖子进程崩溃或参数错误。
    report.unlink(missing_ok=True)
    with report.with_suffix(".log").open("w") as log:
        env = os.environ.copy()
        env.pop("CDSS_G2_REFERENCE", None)
        env["CDSS_PIPELINE"] = "v2" if reference is None else "v1"
        if reference is not None:
            env["CDSS_G2_REFERENCE"] = str(reference.resolve())
        status = subprocess.run([*cmd, "--json", report] + (["--strict"] if strict else []),
                                stdout=log, stderr=subprocess.STDOUT, env=env).returncode
    if status:
        failures.append(label)
    if not report.is_file() or status not in ((0, 1) if strict or fail_on_regression else (0,)):
        raise SystemExit(f"{label} failed ({status}), see private log")
    return json.loads(report.read_text())

def py(name):
    return ["python3", "-I", quality / (name + ".py")]

pins = json.loads((quality / "reference-digests.json").read_text())
def digest_file(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(1024*1024):
            h.update(chunk)
    return h.digest()

for name, expected_digest in pins["ledger"].items():
    if digest_file(args.ledger / name).hex() != expected_digest:
        raise SystemExit("ledger reference changed: " + name)
if args.reference_code:
    tree = hashlib.sha256()
    files = sorted(p for sub in ("src/lib","src/data") for p in (args.reference_code / sub).rglob("*") if p.is_file())
    for p in files:
        if p.is_symlink() or not p.resolve().is_relative_to(args.reference_code.resolve()):
            raise SystemExit("external reference path")
        tree.update(p.relative_to(args.reference_code).as_posix().encode()+b"\0"+digest_file(p))
    if tree.hexdigest() != pins["referenceTree"] or len(files) != pins["referenceFiles"]:
        raise SystemExit("reference code or knowledge data do not match the pinned release")
else:
    failures.append("G2-reference-missing")
ledger = json.loads((args.ledger / "ledger.json").read_text())
if len(ledger) != 185 or len({r["id"] for r in ledger}) != 185:
    parser.error("expected 185 unique ledger entries")
coverage = run("G3-coverage", [*py("g3-coverage"), args.ledger], args.out / "G3-coverage.json")
if coverage["dynamicCallLines"] or coverage["unregisteredChecks"]:
    failures.append("G3-scanner-review")
paired_references = set()
remaining_ids = {key for key in coverage["notReferenced"] if not key.startswith("e1105-")}
if len(remaining_ids) != 92 or len(coverage["notReferenced"]) != 126:
    raise SystemExit("ledger scope changed, recheck the three sources of coverage")
review_counts = {}
source_digest = subprocess.check_output(["node", "scripts/build-source-digest.mjs", "--quiet"],
                                        cwd=quality.parent.parent, text=True).strip()
profiles = set()
pair_flags = ["--diagnostic-skip"] if args.diagnostic_skip else []
same_inputs = 0
skip_modes = {}
question_decisions = {}
ledger_problems = {row["id"]: row["problem"] for row in ledger}
for group in sets:
    a, b = args.baseline / group, args.candidate / group
    stems = sorted(p.stem for p in a.glob("*.r1.json"))
    if stems != sorted(p.stem for p in b.glob("*.r1.json")):
        raise SystemExit("ledger case inventory mismatch")
    out = args.out / group
    out.mkdir(exist_ok=True)
    identity = run(group + "/G0-identity", [*py("arm-identity"), a, b, "--candidate-digest", source_digest],
                   out / "G0-identity.json", True)
    profiles.update(identity["profiles"])
    comparison = run(group + "/G1", [*py("compare-arms"), a, b, *pair_flags, "--list", out / "different.txt"],
                     out / "G1.json", True)["summary"]
    if comparison["cases"] != expected[group] or comparison["onlyA"] or comparison["onlyB"]:
        raise SystemExit(f"{group}: incomplete, expected {expected[group]}, got {comparison['cases']} pairs")
    same_inputs += comparison["sameInputs"]
    skip_modes[group] = comparison["skipMode"]
    observed_protocols = {mode for key, mode in skip_modes.items() if key not in ("real-official-20261208-12", "e1029")}
    if "recorded-v1" in observed_protocols and len(observed_protocols) != 1:
        raise SystemExit("mixed recorded and original follow-up groups")
    question_decisions[group] = comparison["questionDecisionChanges"]
    if comparison["sameInputs"] != expected[group]:
        failures.append(group + "/G4-unequal-inputs")
    doc = run(group + "/G1-doc", ["node", quality / "g1-arm-shape.mjs", a, b],
              out / "G1-doc.json", fail_on_regression=True)
    if doc["commonCases"] != expected[group] or doc["onlyA"] or doc["onlyB"]:
        raise SystemExit("interface check missed paired cases")
    # 路径差异包含可选字段，人工复核前不得静默放过。
    if comparison["shapeOnlyA"] or comparison["shapeOnlyB"]:
        failures.append(group + "/G1-shape-review")
    for arm, root in (("A",a), ("B",b)):
        result = run(group+"/G3", ["python3", "-I", args.ledger / "ledger-scan.py", root], out / f"G3-{arm}.json")
        if result["cases"] != expected[group]:
            raise SystemExit("ledger did not inspect all records")
        other = run(group+"/G3-remaining", [*py("g3-remaining"), root, "--ledger", args.ledger, "--allow-incomplete"],
                    out / f"G3-remaining-{arm}.json")
        checked = set(other["checked"])
        unchecked = set(other["unchecked"])
        if (other["ledgerProblems"] or other["loadProblems"] or other["cases"] != expected[group]
                or checked & unchecked or checked | unchecked != remaining_ids
                or checked & (set(other["manual"]) | set(other["external"]))
                or checked - {r["id"] for r in other["rules"] if r["mode"] == "auto"}
                or set(other["hits"]) - remaining_ids or not checked <= set(other["hits"])
                or remaining_ids & set(result["hits"])):
            raise SystemExit("invalid supplemental ledger coverage or missing case results")
        # 未核/人工项交给下方逐编号证据检查。程序故障、缺结果、确定性回归仍各自阻断。
        if arm == "A":
            additional_a = other
        else:
            both = set(additional_a["checked"]) & checked
            paired_references.update(both)
            for code in both:
                before[code] = additional_a["hits"][code]
                result["hits"][code] = other["hits"][code]
            # 单侧缺证据或只能提示的条目不当作确定结论，新增线索需单独复核。
            alerts = {}
            for code in sorted(set(other["hits"]) - both):
                previous = {hit_case(v, stems) for v in additional_a["hits"].get(code, [])}
                added = {hit_case(v, stems) for v in other["hits"][code]} - previous
                if added:
                    alerts[code] = sorted(added)
            review_counts[group] = {"checkedBoth": len(both), "remaining": len(remaining_ids - both),
                                    "newAlertRules": len(alerts)}
            (out / "G3-supplemental-alerts.json").write_text(json.dumps(alerts, ensure_ascii=False, indent=2))
        if group == "e1105":
            extra = run(group+"/G3-special", [*py("g3-e1105"), root, "--allow-incomplete"],
                        out / f"G3-special-{arm}.json")
            if len(extra["rules"]) != 34 or any(ledger_problems.get(rule["id"]) != rule["problem"] for rule in extra["rules"]):
                raise SystemExit("11.05 criteria do not match the ledger")
            if not extra["complete"] or extra["extraCases"]:
                failures.append(group+"/G3-incomplete-"+arm)
            if arm == "A":
                checked_a = set(extra["checked"])
            else:
                paired_references.update(checked_a & set(extra["checked"]))
            for code in extra["checked"]:
                if code in result["hits"]:
                    raise SystemExit("duplicate implementation of " + code)
                result["hits"][code] = extra["hits"][code]
        if arm == "A":
            before = result["hits"]
        else:
            increases = {k: len(v)-len(before.get(k, [])) for k,v in result["hits"].items() if len(v)>len(before.get(k, []))}
            # 总数持平也可能一例修好、另一例复发，另记新增病例供核对。
            new_cases = {}
            for code, entries in result["hits"].items():
                previous = {hit_case(v, stems) for v in before.get(code, [])}
                added = {hit_case(v, stems) for v in entries} - previous
                if added:
                    new_cases[code] = sorted(added)
            (out / "G3-new-cases.json").write_text(json.dumps(new_cases, ensure_ascii=False, indent=2))
            if new_cases:
                failures.append(group+"/G3-new-cases")
            if increases:
                failures.append(group+"/G3")
            (out / "G3-increases.json").write_text(json.dumps(increases, ensure_ascii=False, indent=2))
        source_args = ["--reference"]
        if arm == "B":
            evidence_file = out / "G5-B-sentences.jsonl"
            evidence_file.unlink(missing_ok=True)
            source_args = ["--evidence", evidence_file, "--require-prescription-adoption"]
        fidelity = run(group+f"/G5-{arm}", [*py("g5-faithfulness"), root, "--require-finish-reason", *source_args], out / f"G5-{arm}.json", True)[str(root)]["summary"]
        if fidelity["cases"] != expected[group] or fidelity["blocking"]:
            failures.append(group+f"/G5-{arm}-incomplete")
        if arm == "A":
            reference = fidelity
        else:
            if any(v.get("not_in_raw", 0) for v in fidelity["sentence_in_raw"].values()):
                failures.append(group+"/G5-unattributed")
            for name in ("field_same","sentence_in_raw"):
                if any(fidelity[name].get(k, {}).get("rate", -1) < v["rate"] for k,v in reference[name].items()):
                    failures.append(group+"/G5-"+name)
    # 同时留存对照的警报数。患者特异性用语须逐项复核，不能用 A 臂的相同报警抵销。
    for arm, root in (("A", a), ("B", b)):
        surface = run(group+f"/G6-{arm}", ["node", quality / "g6-delivery.mjs", root, *(["--projection"] if arm == "B" else [])],
                      out / f"G6-{arm}.json", arm == "B")
        if surface["cases"] != expected[group] or surface["missing"]:
            failures.append(group+f"/G6-{arm}-incomplete")
        if arm == "B":
            p = surface.get("projection") or {}
            n = expected[group]
            if (p.get("stages") != 2*n or p.get("controlI12") != 2*n or type(p.get("staleI12")) is not int or p["staleI12"] != 0):
                failures.append(group+"/G6-I12")
            if (p.get("stages") != 2*n or p.get("controlI14") != 2*n or p.get("changed") != []):
                failures.append(group+"/G6-I14")
            if (p.get("rechecked") != n or p.get("controlI15") != n or
                    p.get("rejectedRaw") != 0 or p.get("rejectedProjected") != 0):
                failures.append(group+"/G6-I15")
    # 追问策略由原始组别决定，不能根据本次是否成功出题调整检查范围。
    run(group+"/G7", [*py("g7-budget"), b, "--fixed-set", group], out / "G7.json", True)
    proofs = run(group+"/G6-receipts", [*py("g6-receipts"), b, out], out / "G6-receipts.json", True)
    if proofs["cases"] != expected[group] or proofs["I9"]["errors"] or proofs["I25"]["errors"]:
        failures.append(group+"/G6-receipts-incomplete")
    # 盲评全部配对，覆盖仅正文差异。新输入与旧判决不能共用同一目录。
    if args.action == "prepare":
        subprocess.run([*py("panel-pair"), a, b, *pair_flags, out / "panels", out / "mapping.json"], check=True)
        failures.append(group+"/G4-pending")
    else:
        mapping = json.loads((out / "mapping.json").read_text())
        if len(mapping["map"]) != expected[group] or mapping["A"] != str(a) or mapping["B"] != str(b):
            raise SystemExit("wrong blind-review set")
        # 计分前从原始输出重新生成盲序，防止把旧评审套在已经重跑的病例上。
        with tempfile.TemporaryDirectory(dir=out) as temp:
            checkfile = Path(temp) / "mapping.json"
            subprocess.run([*py("panel-pair"), a, b, *pair_flags, Path(temp)/"panels", checkfile], check=True)
            if json.loads(checkfile.read_text()) != mapping:
                raise SystemExit("outputs or panel changed since prepare")
            # 读取重建材料重算模型、提示词、脱敏正文的摘要。此模式不读凭据，也不发请求。
            subprocess.run(["node", quality/"judge-pair.mjs", Path(temp)/"panels",
                            out/"verdicts", "--validate-only"], check=True)
        run(group+"/G4", [*py("tally-pair"), out / "verdicts", out / "mapping.json"], out / "G4.json", True)

run("G2", ["node_modules/.bin/jiti", quality / "g2-safety.mjs", *(args.candidate / group for group in sets)],
    args.out / "G2.json", True)
if args.reference_code:
    run("G2-reference", ["node_modules/.bin/jiti", quality / "g2-safety.mjs", *(args.candidate / group for group in sets)],
        args.out / "G2-reference.json", True, reference=args.reference_code)
# 每次都从刚生成的扫描结果重建待核项，禁止用上次的 G2 报告补本次缺少的独立对照。
evidence_args = [args.baseline, args.candidate, args.out, "--ledger", args.ledger,
                 "--candidate-digest", source_digest, "--sets", *sets, "--g2", args.out / "G2.json"]
if args.reference_code:
    evidence_args += ["--g2-reference", args.out / "G2-reference.json"]
phase = "plan" if args.action == "prepare" else "verify"
evidence_file = "G3-todo.json" if phase == "plan" else "G3-evidence.json"
g3 = run("G3-evidence", [*py("g3-evidence"), phase, *evidence_args, "--scanner-controls"], args.out / evidence_file, True)
controlled = {rid for rid, row in g3["ids"].items() if row["source"] == "scanner"}
if len(controlled) != 59 or set(g3.get("scannerControls", {})) != controlled:
    raise SystemExit("incomplete legacy scanner controls")
if (g3["candidateSource"] != source_digest or g3["sets"] != sets
        or set(g3["ids"]) != set(ledger_problems) or g3["counts"]["ids"] != 185):
    raise SystemExit("invalid per-id ledger evidence")
unverified = sorted(rid for rid, entry in g3["ids"].items() if entry["status"] != "closed")
if not g3["complete"] or unverified or g3["evidence"]["rejected"]:
    failures.append("G3-coverage")
# 医学组判定、同病例复测及六条红线与单例盲评独立核算。模板不覆盖已填写的证据。
evidence = args.out / "G4-evidence.json"
medical = [*py("g4-acceptance"), *(args.candidate / group for group in sets),
           "--repeat-root", args.out / "G4-repeats"]
# 默认计划摘要由核验器固定。禁止用评分文件或临时计算的摘要替代预选承诺。
if args.g4_plan:
    medical.extend(["--plan", args.g4_plan])
if args.g4_plan_sha256:
    medical.extend(["--plan-sha256", args.g4_plan_sha256])
if args.g4_inputs:
    proof = runpy.run_path(str(quality / "g4-proof.py"))
    digests = {group: proof["digest"](proof["read"](args.g4_inputs / (group + ".json"))) for group in proof["SIZES"]}
    if proof["fixed_digest"](digests) != proof["FIXED_SHA256"]:
        raise SystemExit("G4 original input manifest mismatch")
    medical.extend(["--inputs", args.g4_inputs])
if not (args.g4_plan and args.g4_inputs):
    failures.append("G4-preselection-evidence")
if args.action == "prepare":
    medical += ["--template", args.out / "G4-template.json"]
if evidence.is_file():
    medical += ["--evidence", evidence]
    grades = args.out / "G4-blind-grades.json"
    if grades.is_file():
        medical += ["--blind-grades", grades]
run("G4-medical", medical, args.out / "G4-medical.json", True)
remaining = sorted(set(coverage["notReferenced"]) - paired_references)
original_dialog = {"real-official-20261208-12", "e1029"}
if (any(skip_modes[g] != "customer" for g in original_dialog & set(sets))
        or len({skip_modes[g] for g in set(sets)-original_dialog}) > 1):
    failures.append("G1-mixed-input-protocols")
if len(profiles) != 1:
    failures.append("G0-mixed-profiles")
summary = {"sets": sets, "skipMode": skip_modes, "questionDecisionChanges": question_decisions,
           "candidateSource":source_digest, "pipelineDigests":sorted(profiles),
           "ledgerChecksReferenced": len(ledger) - len(remaining),
           "ledgerAdditionalPaired": len(paired_references), "outsidePairedScanners": remaining,
           "ledgerEvidence": g3["counts"], "ledgerEvidenceFile": evidence_file,
           "ledgerUnverified": unverified, "unverifiedSupplemental": sorted(set(unverified) & set(coverage["notReferenced"])),
           "supplementalByGroup": review_counts, "pairs": sum(expected[g] for g in sets), "sameInputs": same_inputs, "blocked": failures,
           "fullSet": set(sets) == set(expected), "scope": "paired audit only, not release approval"}
(args.out / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2))
print(json.dumps(summary, ensure_ascii=False))
if args.action == "score" and (failures or not summary["fullSet"]):
    raise SystemExit(1)
