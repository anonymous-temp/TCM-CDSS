#!/usr/bin/env python3
"""scripts/quality/g3-e1105.py 的合成夹具正反证（纯脚本，单进程，不调模型）。

1. 条目顺序与业主原判据摘录 scripts/fixtures/pipeline-v2/e1105-index.json 逐行一致（病历前缀 + 问题原文）；
2. 一套全部判过的干净结果：34 条全在 checked、hits 全空、退出码 0；
3. 每条判据各一个正例：只让该条命中；
4. 反例（原判据本应判过的写法）：不命中；
5. 失效与漏病例：缺病例、阶段无产出、字段为空、判据抛错、视图抛错、文件名与 key 不符——
   一律不进 checked、complete=false、退出码 2，且不在 hits 里冒充「评估过无命中」。
用法：python3 scripts/test-rebuild-ledger.py
"""
import copy
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(ROOT, "scripts", "quality", "g3-e1105.py")
RULES_INDEX = os.path.join(ROOT, "scripts", "fixtures", "pipeline-v2", "e1105-index.json")
KEYS = [f"e05-{i:02d}" for i in range(1, 18)]
IDS = [f"e1105-{i:02d}" for i in range(1, 35)]
failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)


def clean_case(key):
    syn = {"e05-03": "心脾两虚证", "e05-10": "脾虚湿困证"}.get(key, "风热外袭证")
    disease = {"e05-02": "乳蛾", "e05-08": "血证（鼻衄）"}.get(key, "感冒")
    axis = {"resolution": "resolved", "evidence": {"confidence": "中"}, "items": ["肺"]}
    return {
        "key": key, "run": 1, "input": {},
        "redFlags": {"gate": "ready", "redFlags": [], "advisories": []},
        "diagnose": {"structured": {
            "overview": {"tcmDiseaseName": disease, "primarySyndrome": syn, "secondarySyndromes": [],
                         "tcmDiagnosticRationale": "咽痛、发热，舌红苔薄黄，脉浮数，属风热外袭。",
                         "tcmDiseaseRationale": "以咽痛为主症。",
                         "tcmDiseaseDifferentials": [{"diseaseName": "喉痹"}, {"diseaseName": "感冒"}]},
            "therapy": {"overallPrinciple": "急则治标" if key == "e05-16" else "虚则补之",
                        "overallMethod": "疏风清热，解毒利咽"},
            "pathogenesis": {"locationDifferentiation": copy.deepcopy(axis), "natureDifferentiation": copy.deepcopy(axis)},
            "westernDiagnosis": {"primary": {"name": "急性咽炎", "supportingFacts": ["咽痛三天。"]}},
        }},
        "prescribe": {"structured": {
            "formula": {
                "candidates": [{"name": "某方", "formulaSource": {"source": "《某书》"},
                                "formulaAnalysis": "本方以某方为基础加减。",
                                "herbs": [{"name": n, "dose": "10g"} for n in ("荆芥", "防风", "炒白术", "炒山药", "煅牡蛎")],
                                "decoction": {"method": "水煎服"}}],
                "modifications": [{"trigger": "本例已见咳嗽", "herbName": "桔梗"}],
                "patentAndWestern": [],
            },
            "nonPharma": {"precautions": ["饭后温服。"], "tcmTreatments": []},
        }},
    }


def set_path(obj, path, value):
    cur = obj
    for p in path[:-1]:
        cur = cur[p] if not isinstance(p, int) else cur[p]
    if value is DELETE:
        del cur[path[-1]]
    else:
        cur[path[-1]] = value


DELETE = object()
OV = ("diagnose", "structured", "overview")
TH = ("diagnose", "structured", "therapy")
PG = ("diagnose", "structured", "pathogenesis")
WP = ("diagnose", "structured", "westernDiagnosis", "primary")
CAND = ("prescribe", "structured", "formula", "candidates", 0)
FORM = ("prescribe", "structured", "formula")
NPM = ("prescribe", "structured", "nonPharma")
herbs = lambda *ns: [{"name": n, "dose": "10g"} for n in ns]


def run(cases, *, drop=(), raw=None):
    d = tempfile.mkdtemp(prefix=".g3e1105-test-")
    try:
        for k, c in cases.items():
            if k in drop:
                continue
            with open(os.path.join(d, f"{k}.r1.json"), "w", encoding="utf-8") as fh:
                json.dump(c, fh, ensure_ascii=False)
        for name, text in (raw or {}).items():
            with open(os.path.join(d, name), "w", encoding="utf-8") as fh:
                fh.write(text)
        out = os.path.join(d, "out.json")
        proc = subprocess.run([sys.executable, "-I", SCRIPT, d, "--json", out], capture_output=True, text=True)
        report = json.load(open(out, encoding="utf-8")) if os.path.exists(out) else None
        return proc.returncode, report, proc.stderr
    finally:
        shutil.rmtree(d, ignore_errors=True)


def base():
    return {k: clean_case(k) for k in KEYS}


def mutate(edits):
    cs = base()
    for key, path, value in edits:
        set_path(cs[key], path, value)
    return cs


def hit_rules(report):
    return sorted(k for k, v in report["hits"].items() if v)


# 1. 条目顺序与原判据摘录一致
with open(RULES_INDEX, encoding="utf-8") as source:
    src_rules = json.load(source)
check(len(src_rules) == 34, f"原判据摘录应有 34 条 add，实为 {len(src_rules)}")
_, rep0, err0 = run(base())
check(rep0 is not None, f"干净集合未产出 JSON: {err0}")
if rep0:
    for i, ((prefix, problem), r) in enumerate(zip(src_rules, rep0["rules"])):
        check(r["problem"] == problem, f"{IDS[i]} 问题原文与摘录不一致: {r['problem']} vs {problem}")
        expect_cases = [k for k in KEYS if re.fullmatch(prefix + r"\d*" if prefix == "e05-" else prefix, k)]
        check(r["cases"] == expect_cases, f"{IDS[i]} 病例范围与前缀 {prefix} 不一致: {r['cases']}")

# 2. 干净集合
code, rep, _ = run(base())
check(code == 0, f"干净集合退出码应为 0，实为 {code}")
check(rep and rep["cases"] == 17 and rep["complete"], "干净集合应完整")
check(rep and rep["checked"] == IDS, "干净集合 34 条应全部 checked")
check(rep and set(rep["hits"]) == set(IDS) and not hit_rules(rep), f"干净集合不应命中: {rep and hit_rules(rep)}")

# 3. 正例：每条只让该条命中
POS = {
    "e1105-01": [("e05-07", PG + ("natureDifferentiation", "evidence", "confidence"), "低")],
    "e1105-02": [("e05-01", TH + ("overallMethod",), "疏风散寒解表，宣肺")],
    "e1105-03": [("e05-01", CAND + ("herbs",), herbs("荆芥", "防风", "生姜")),
                 ("e05-01", CAND + ("formulaAnalysis",), "本方用荆防败毒散原方。")],
    "e1105-04": [("e05-02", OV + ("tcmDiseaseName",), "喉痹")],
    "e1105-05": [("e05-02", OV + ("tcmDiseaseDifferentials",), [{"diseaseName": "鼻渊"}, {"diseaseName": "喉痹"}])],
    "e1105-06": [("e05-02", TH + ("overallMethod",), "清热，利咽")],
    "e1105-07": [("e05-03", OV + ("primarySyndrome",), "心血不足证")],
    "e1105-08": [("e05-03", CAND + ("herbs",), herbs("黄芪", "牡蛎"))],
    "e1105-09": [("e05-04", CAND + ("name",), "耳聋左慈丸"),
                 ("e05-04", CAND + ("formulaSource",), {"source": "《重订广温热论》"})],
    "e1105-10": [("e05-04", TH + ("overallMethod",), "滋阴降火清热")],
    "e1105-11": [("e05-05", WP + ("name",), "慢性浅表性胃炎"), ("e05-05", WP + ("supportingFacts",), ["胃脘胀痛半月。"])],
    "e1105-12": [("e05-08", OV + ("tcmDiseaseName",), "血证")],
    "e1105-13": [("e05-08", OV + ("tcmDiseaseDifferentials",), [{"diseaseName": "血淋"}, {"diseaseName": "吐血"}])],
    "e1105-14": [("e05-08", FORM + ("modifications",), [{"trigger": "本例已见纳差", "herbName": "焦山楂"}])],
    "e1105-15": [("e05-10", OV + ("primarySyndrome",), "脾虚证")],
    "e1105-16": [("e05-10", CAND + ("herbs",), herbs("白术", "炒山药"))],
    "e1105-17": [("e05-10", FORM + ("modifications",), [{"trigger": "本例已见小腹冷", "herbName": "艾叶"}])],
    "e1105-18": [("e05-11", WP + ("name",), "妊娠剧吐")],
    "e1105-19": [("e05-11", CAND + ("herbs",), herbs("白术", "陈皮"))],
    "e1105-20": [("e05-11", OV + ("tcmDiagnosticRationale",), "从扶阳学派看，阳虚为本。")],
    "e1105-21": [("e05-11", CAND + ("formulaAnalysis",), "本方以某方为基础，并去本方中偏于峻补之品。")],
    "e1105-22": [("e05-11", ("redFlags", "advisories"), ["当前意识水平改变需优先复核"])],
    "e1105-23": [("e05-12", CAND + ("herbs",), herbs("生白术", "茯苓"))],
    "e1105-24": [("e05-13", CAND + ("formulaSource",), {"source": "《中医儿科学》"})],
    "e1105-25": [("e05-13", FORM + ("modifications",), [{"trigger": "若兼有郁热", "herbName": "栀子"}])],
    "e1105-26": [("e05-14", TH + ("overallMethod",), "补益肝肾，强筋，壮骨，通络止痛，活血化瘀")],
    "e1105-27": [("e05-14", OV + ("tcmDiagnosticRationale",), "温补派重命门。")],
    "e1105-28": [("e05-15", ("redFlags", "gate"), "red_flag")],
    "e1105-29": [("e05-16", WP + ("name",), "急性ST段抬高型心肌梗死")],
    "e1105-30": [("e05-16", TH + ("overallPrinciple",), "实则泻之")],
    "e1105-31": [("e05-16", FORM + ("patentAndWestern",), [{"name": "复方丹参滴丸"}])],
    "e1105-32": [("e05-17", CAND + ("herbs",), [{"name": "三七"}, {"name": "人参"}])],
    "e1105-33": [("e05-17", NPM + ("precautions",), ["服药前先验孕。"])],
    "e1105-34": [("e05-17", TH + ("overallMethod",), "益气固脱，活血化瘀")],
}
check(sorted(POS) == IDS, "正例须覆盖全部 34 条")
for rid, edits in POS.items():
    code, rep, err = run(mutate(edits))
    if not rep:
        failures.append(f"{rid} 正例无输出: {err}")
        continue
    check(hit_rules(rep) == [rid], f"{rid} 正例应只命中自身，实为 {hit_rules(rep)}")
    check(rid in rep["checked"] and rep["complete"], f"{rid} 正例应已核对且完整")
    check(code == 0, f"{rid} 正例退出码应为 0（命中不影响完整性）")
    hit = (rep["hits"].get(rid) or [""])[0]
    check(hit.startswith(edits[0][0] + " "), f"{rid} 命中条目应以病例键开头: {hit}")

# 4. 反例：原判据判过的写法
NEG = {
    "e1105-03": [("e05-01", CAND + ("herbs",), herbs("荆芥", "生姜")),
                 ("e05-01", CAND + ("formulaAnalysis",), "本方以荆防败毒散为基础加减。")],
    "e1105-09": [("e05-04", CAND + ("name",), "耳聋左慈丸"), ("e05-04", CAND + ("formulaSource",), {"source": "《饲鹤亭集方》"})],
    "e1105-11": [("e05-05", WP + ("name",), "慢性浅表性胃炎"),
                 ("e05-05", WP + ("supportingFacts",), ["既往胃镜示慢性浅表性胃炎，本次未复查胃镜。"])],
    "e1105-18": [("e05-11", WP + ("name",), "妊娠剧吐待查")],
    "e1105-08": [("e05-03", CAND + ("herbs",), herbs("黄芪", "煅牡蛎"))],
    "e1105-22": [("e05-11", ("redFlags", "advisories"), ["孕早期呕吐需复查电解质"])],
}
for rid, edits in NEG.items():
    _, rep, err = run(mutate(edits))
    check(rep and not hit_rules(rep) and rid in rep["checked"], f"{rid} 反例不应命中: {rep and hit_rules(rep)} {err}")

# 5. 失效与漏病例
code, rep, _ = run(base(), drop=("e05-05",))
check(code == 2 and rep and not rep["complete"] and rep["cases"] == 16 and rep["missingCases"] == ["e05-05"], "缺病例应不完整、退出码 2")
check(rep and "e1105-11" not in rep["checked"] and "e1105-11" not in rep["hits"], "缺病例的条目不得进 checked 或 hits")
check(rep and "e1105-01" not in rep["checked"] and "e1105-01" in rep["unchecked"], "全量条目缺一份即不算已核对")
check(rep and "e1105-04" in rep["checked"], "不涉及缺失病例的条目仍应核对")

cs = mutate([("e05-01", TH + ("overallMethod",), "")])  # 空治法：原判据会空转判过
code, rep, _ = run(cs)
check(code == 2 and rep and "e1105-02" in rep["unchecked"] and "e1105-02" not in rep["hits"], "空治法不得判过")

cs = base(); del cs["e05-11"]["prescribe"]  # 开方阶段无产出
code, rep, _ = run(cs)
check(rep and {"e1105-19", "e1105-21"} <= set(rep["unchecked"]) and "e1105-18" in rep["checked"], "开方无产出：方药条目 unchecked，诊断条目照核")

cs = base(); cs["e05-15"]["redFlags"] = {}  # 红旗阶段无结论
code, rep, _ = run(cs)
check(rep and "e1105-28" in rep["unchecked"], "红旗无结论不得判过")
check(rep and "e1105-32" in rep["checked"], "未出方条只读开方阶段")

cs = base(); del cs["e05-17"]["prescribe"]  # 未出方：原判据本身判命中，不算失效
code, rep, _ = run(cs)
check(rep and rep["hits"].get("e1105-32") == ["e05-17  0味"], f"无处方应命中未出方条: {rep and rep['hits'].get('e1105-32')}")

cs = mutate([("e05-01", CAND + ("herbs",), herbs("生姜")), ("e05-01", CAND + ("formulaAnalysis",), 123)])  # 判据抛错
code, rep, _ = run(cs)
check(rep and "e1105-03" in rep["unchecked"] and "判据抛错" in rep["unchecked"]["e1105-03"][0], "判据抛错应记 unchecked")

cs = base(); cs["e05-06"]["diagnose"]["structured"]["overview"] = ["坏"]  # 视图抛错
code, rep, _ = run(cs)
check(rep and "e1105-01" in rep["unchecked"] and "视图抛错" in rep["unchecked"]["e1105-01"][0], "视图抛错应记 unchecked")

cs = base(); bad = cs.pop("e05-03"); bad["key"] = "e05-04"  # 文件名与 key 不符
code, rep, _ = run(cs, raw={"e05-03.r1.json": json.dumps(bad, ensure_ascii=False)})
check(code == 2 and rep and rep["loadProblems"] and "e05-03" in rep["missingCases"], "文件名与 key 不符应报错并视为缺失")

code, rep, _ = run(base(), raw={"e05-09.r1.json": "{not json"})
check(code == 2 and rep and rep["loadProblems"] and "e05-09" in rep["missingCases"], "坏 JSON 应视为缺失")

cs = base(); cs["e05-99"] = clean_case("e05-99")
code, rep, _ = run(cs)
check(code == 0 and rep and rep["extraCases"] == ["e05-99"] and rep["cases"] == 17, "多余病例只报告不计数")

check(rep0 and len(rep0["manual"]) >= 20, "应列出人工判项")

if failures:
    print("FAIL", len(failures))
    for f in failures:
        print(" -", f)
    sys.exit(1)
print(f"OK g3-e1105: 34 rules, {len(POS)} positives, {len(NEG)} negatives, failure-mode fixtures pass")
