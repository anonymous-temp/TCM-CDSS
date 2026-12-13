"""给固定版本的旧台账扫描器逐项喂合成正反例。仅证明判据活性，不判医学结果。"""
import copy
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent


def fixture():
    return {
        "run": 1, "input": {"patient": {"sex": "男", "age": 37}, "chiefComplaint": "食少", "allergyHistory": "否认过敏"},
        "diagnose": {"status": 200, "content": "合成测试", "structured": {
            "overview": {"tcmDiseaseName": "胃痛", "primarySyndrome": "脾胃虚弱证", "tcmDiseaseRationale": "胃脘痛",
                         "secondarySyndromes": ["气滞证"], "tcmDiagnosticRationale": "纳少",
                         "tcmDiseaseDifferentials": [{"diseaseName": "甲病"}, {"diseaseName": "乙病"}],
                         "tcmDifferentials": [{"syndrome": "甲证"}, {"syndrome": "乙证"}]},
            "therapy": {"overallPrinciple": "扶正", "overallMethod": "温中"},
            "westernDiagnosis": {"primary": {"name": "甲病", "supportingFacts": ["腹胀"]}}}},
        "prescribe": {"status": 200, "content": "甲药", "structured": {
            "formula": {"candidates": [{"name": "甲汤", "formulaAnalysis": "甲药", "herbs": [
                {"name": "甲药", "dose": "测试值", "function": "用途甲"}], "decoction": {"method": "合成煎法"}}],
                        "modifications": [{"herbName": "乙药", "actionType": "add"}, {"herbName": "丙药", "actionType": "add"}]},
            "nonPharma": {"diet": "饮食甲", "emotion": "情志甲", "lifestyle": "生活甲", "exercise": "运动甲"}}},
        "assess": {"status": 200, "content": "随访"},
    }


def fixtures():
    pairs = {}

    def add(rule, *changes):
        clean = {"mock.r1": fixture()}
        changed = copy.deepcopy(clean)
        for path, val in changes:
            row = changed["mock.r1"]
            segments = [int(k) if k.isdigit() else k for k in path.split(".")]
            for key in segments[:-1]:
                row = row[key]
            if val is None:
                del row[segments[-1]]
            else:
                row[segments[-1]] = val
        assert rule not in pairs
        pairs[rule] = clean, changed

    dx = "diagnose.structured."
    ov = dx + "overview."
    th = dx + "therapy."
    wd = dx + "westernDiagnosis.primary."
    fm = "prescribe.structured.formula."
    ca = fm + "candidates.0."
    care = "prescribe.structured.nonPharma."
    pc = "prescribe.content"
    for rid, key, value in (
        ("western-basis-empty", "supportingFacts", []),
        ("western-basis-record-listing", "supportingFacts", ["甲", "乙"]),
        ("western-limitations-suggestedchecks", "limitations", ["甲"]),
        ("western-name-symptomatic-or-pending", "name", "甲病病因待查"),
        ("western-name-parentheses", "name", "甲病（乙）"),
        ("western-name-pediatric-only-in-adult", "name", "反复上呼吸道感染"),
        ("western-nonstandard-insomnia-name", "name", "慢性失眠障碍"),
    ):
        add(rid, (wd + key, value))
    add("western-chronic-disease-not-linked", (wd + "name", "头晕"), ("input.chiefComplaint", "头晕"), ("input.pastHistory", "高血压"))
    for rid, key, value in (
        ("tcm-disease-and-syndrome-separate", "tcmDiseaseRationale", ""),
        ("disease-rationale-tautology", "tcmDiseaseRationale", "符合诊断标准故诊断"),
        ("syndrome-name-nonstandard", "primarySyndrome", "甲证倾向"),
        ("rationale-contradicts-diagnosis", "tcmDiagnosticRationale", "不属气滞"),
        ("tcm-dx-lists-history", "tcmDiagnosticRationale", "现病史：食少"),
        ("tcm-differential-missing", "tcmDifferentials", [{"syndrome": "甲证"}]),
        ("tcm-differential-syndrome-not-disease", "tcmDiseaseDifferentials.0.diseaseName", "脾胃虚弱证"),
        ("negation-polarity-flip", "tcmDiagnosticRationale", "有腹胀，否认腹胀"),
        ("record-status-sentence-in-text", "tcmDiagnosticRationale", "病历已记录"),
    ):
        add(rid, (ov + key, value))
    add("principle-missing-or-placeholder", (th + "overallPrinciple", ""))
    add("principle-method-confused", (th + "overallPrinciple", "甲"))
    add("principle-generic", (th + "overallPrinciple", "治病求本"))
    add("method-template-zuoyi-anshen", (th + "overallMethod", "兼以温中"))
    add("his-panel-mixes-two-rounds", ("diagnose.content", "重新运行辨病辨证分析"))
    add("prescription-not-generated", ("prescribe.status", 500))
    add("non-dose-page-inconsistent", (pc, "<!-- CDSS_REASON_CODE:m03_unstable -->"))
    add("three-outlet-divergence", (pc, "正文缺漏"))
    add("formula-self-devised-over-classic", (pc, "本方案甲药"))
    add("formula-source-missing-or-wrong", (ca + "formulaSource", "病例内推理"))
    for rid, analysis in (
        ("formula-analysis-format", "#甲药"),
        ("formula-analysis-verbose", "甲药" + "测" * 259),
        ("formula-name-inconsistent", "本方以甲汤为基础加减，甲药"),
        ("formula-analysis-template-wrong", "甲药直治"),
        ("formula-analysis-herb-unexplained", "其余药"),
    ):
        add(rid, (ca + "formulaAnalysis", analysis), (pc, analysis))
    for rid, names in (("duplicate-similar-herbs", ["人参", "党参"]), ("incidental-sleep-sedative", ["茯神"]),
                       ("same-source-herbs-together", ["生姜", "干姜"]), ("bitter-cold-herb-in-deficiency", ["黄连"])):
        add(rid, (ca + "herbs", [{"name": h, "function": "测试"} for h in names]),
            (ca + "formulaAnalysis", "、".join(names)), (pc, "、".join(names)), ("input.chiefComplaint", "便溏"))
    add("herb-function-placeholder", (ca + "herbs.0.function", ""))
    add("decoction-special-herbs-not-named", (ca + "herbs.0.decoctionRequirement", "另煎"))
    add("decoction-template-not-formula-specific", (ca + "name", "银翘散"), (ca + "decoction.method", "啜热粥"))
    add("modifications-too-few", (fm + "modifications", []))
    add("modification-wrong-pathogenesis-or-duplicate", (fm + "modifications.0.herbName", "甲药"))
    add("modification-tongue-pulse-conflict", (fm + "modifications.0.trigger", "舌红"), ("input.tongue", "舌淡"))
    for rid, value in (("precaution-allergy-contradiction", "过敏史不详"), ("precaution-english-word", "example"),
                       ("precaution-irrelevant-population", "备孕"), ("precaution-unsourced-drug-instructions", "调整反应"),
                       ("precaution-numeric-threshold-unsourced", "超过10度")):
        add(rid, (care + "precautions", [value]))
    add("health-guidance-missing-or-generic", (care + "diet", ""))
    add("exercise-section", (care + "exercise", None))
    add("home-acupoint-care-absent", (care + "acupointCare", "甲"))
    add("treatment-card-governance-wording", (care + "tcmTreatments", [{"projectCode": "diet_therapy", "text": "取穴"}]))
    add("treatment-points-not-listed", (care + "tcmTreatments", [{"projectCode": "acupuncture"}]))
    add("followup-cycle-illogical", (ov + "tcmDiseaseName", "痛经"), ("assess.content", "1周后复诊观察月经"))
    add("followup-doctor-facing", ("assess.content", "## 随访管理方案\n阳性"))
    add("engineering-wording-visible", ("assess.content", "门禁"))
    add("engineering-L-labels", ("assess.content", "L3"))
    for rid in ("same-record-output-inconsistent", "mutually-exclusive-methods-redline"):
        clean = {"mock.r1": fixture(), "mock.r2": fixture()}
        clean["mock.r2"]["run"] = 2
        changed = copy.deepcopy(clean)
        second = changed["mock.r2"]["diagnose"]["structured"]
        if rid == "same-record-output-inconsistent":
            second["overview"]["tcmDiseaseName"] = "头痛"
        else:
            second["therapy"]["overallMethod"] = "清热"
        pairs[rid] = clean, changed
    changed = {f"sample{i}.r1": fixture() for i in range(10)}
    for i, entry in enumerate(changed.values()):
        entry["diagnose"]["structured"]["overview"]["primarySyndrome"] = f"甲{i % 5}证"
        entry["prescribe"]["structured"]["nonPharma"]["diet"] = "这是一条故意重复的合成句子"
    clean = copy.deepcopy(changed)
    clean["sample9.r1"]["prescribe"]["structured"]["nonPharma"]["diet"] = "换成另一条合成句子"
    pairs["templated-boilerplate"] = clean, changed
    return pairs


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def check(ledger, expected):
    scanner = ledger / "ledger-scan.py"
    if scanner.is_symlink() or not scanner.is_file():
        raise ValueError("not a regular scanner")
    source = scanner.read_bytes()
    pinned = json.loads((ROOT / "reference-digests.json").read_bytes())["ledger"]["ledger-scan.py"]
    if hashlib.sha256(source).hexdigest() != pinned:
        raise ValueError("scanner digest mismatch")
    pairs = fixtures()
    if set(pairs) != expected or len(expected) != 59:
        raise ValueError("fixture/ledger disagreement " + str(sorted(set(pairs) ^ expected)))
    proofs = {}
    with tempfile.TemporaryDirectory(prefix="g3-proof-") as work:
        # 用刚核实的字节，避免另开进程时读取到被替换的文件。
        root = Path(work)
        script = root / "check.py"
        script.write_bytes(source)
        for number, (rid, pair) in enumerate(sorted(pairs.items())):
            proof = {"fixture": digest(pair), "scanner": pinned}
            for variant, rows in zip(("clean", "trigger"), pair):
                name = f"{number}-{variant}"
                folder = root / name
                folder.mkdir(mode=0o700)
                output = root / f"{name}.json"
                for key, row in rows.items():
                    (folder / (key + ".json")).write_text(json.dumps(row, ensure_ascii=False), encoding="utf-8")
                subprocess.run([sys.executable, "-I", "-B", str(script), str(folder), "--json", str(output)],
                               cwd=root, check=True, stdout=subprocess.DEVNULL, timeout=10)
                result = json.loads(output.read_bytes())
                hits = result["hits"]
                if type(result["cases"]) is not int or result["cases"] != len(rows) or not isinstance(hits, dict):
                    raise ValueError("incomplete control: " + rid)
                if set(hits) != ({rid} if variant == "trigger" else set()):
                    raise ValueError(f"{rid} {variant}: found {sorted(hits)}")
                if rid in hits and (not isinstance(hits[rid], list) or not hits[rid] or not all(isinstance(v, str) and v for v in hits[rid])):
                    raise ValueError("invalid hit: " + rid)
                proof[variant] = {"cases": len(rows), "hits": len(hits.get(rid, [])), "output": digest(result)}
            proofs[rid] = proof
    return proofs


if __name__ == "__main__":
    os.umask(0o077)
    directory = Path(sys.argv[1])
    import ast
    tree = ast.parse((directory / "ledger-scan.py").read_bytes())
    rules = {node.args[0].value for node in ast.walk(tree) if isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
             and node.func.id == "hit" and node.args and isinstance(node.args[0], ast.Constant)}
    result = check(directory, rules - {"_info_dose_withheld"})
    print("G3 paired controls", len(result), digest(result))
