#!/usr/bin/env python3
"""g3-remaining.py 的合成夹具测试：每条可执行判据一个「好」例（不得命中，负对照）与一个「坏」例（必须命中）；
外部/评审项必须进 unchecked；缺字段记 unchecked 不判过；整体输出形状与台账核对。

用法：python3 -I scripts/test-rebuild-g3-remaining.py [--ledger <台账目录>]
不读真实病例：全部夹具在本文件内合成。"""
import copy
import importlib.util
import json
import os
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("g3r", HERE / "quality" / "g3-remaining.py")
g3r = importlib.util.module_from_spec(spec)
sys.modules["g3r"] = g3r
spec.loader.exec_module(g3r)
os.umask(0o077)

FAILS = []


def check(cond, msg):
    if not cond:
        FAILS.append(msg)


def dj(content_obj):
    return f"正文<!-- DIAGNOSIS_JSON_START -->{json.dumps(content_obj, ensure_ascii=False)}<!-- DIAGNOSIS_JSON_END -->"


HERBS = [
    {"name": "紫苏叶", "role": "君", "function": "散寒解表，宣肺", "dose": "10g", "targetPathogenesis": "风寒束肺"},
    {"name": "苦杏仁", "role": "臣", "function": "降气止咳", "dose": "9g", "targetPathogenesis": "肺气上逆"},
    {"name": "陈皮", "role": "佐", "function": "理气燥湿化痰", "dose": "6g", "targetPathogenesis": "痰湿阻肺"},
    {"name": "法半夏", "role": "佐", "function": "燥湿化痰", "dose": "9g", "targetPathogenesis": "痰湿阻肺"},
    {"name": "茯苓", "role": "佐", "function": "健脾渗湿", "dose": "10g", "targetPathogenesis": "脾虚生痰"},
    {"name": "前胡", "role": "臣", "function": "降气化痰", "dose": "9g", "targetPathogenesis": "肺气上逆"},
    {"name": "桔梗", "role": "佐", "function": "宣肺利咽", "dose": "6g", "targetPathogenesis": "肺气不宣"},
    {"name": "枳壳", "role": "佐", "function": "理气宽中", "dose": "6g", "targetPathogenesis": "气机不畅"},
    {"name": "甘草", "role": "使", "function": "调和诸药", "dose": "3g", "targetPathogenesis": "调和"},
    {"name": "生姜", "role": "使", "function": "温肺止咳", "dose": "3片", "targetPathogenesis": "风寒"},
]


def base_case():
    dx = {
        "overview": {
            "tcmDiseaseName": "咳嗽", "primarySyndrome": "风寒袭肺证", "secondarySyndromes": [],
            "tcmDiseaseRationale": "以咳嗽为主症，咳痰色白，故属咳嗽，与感冒相鉴别。",
            "tcmDiagnosticRationale": "受凉后咳嗽，咳痰色白，舌淡红，苔薄白，脉浮，属风寒袭肺证。",
            "overallPathogenesis": "风寒外袭，肺失宣降。",
            "tcmDiseaseDifferentials": [{"diseaseName": "感冒"}, {"diseaseName": "喉痹"}],
        },
        "pathogenesis": {
            "locationDifferentiation": {"items": ["肺"], "details": [{"location": "肺", "basis": "咳嗽"}]},
            "natureDifferentiation": {"items": ["寒"]},
            "chain": [{"nodeId": "P1", "patientFact": "咳嗽", "syndromeEvidence": "苔薄白",
                       "pathogenesis": "风寒束肺，肺气失宣", "therapyDirection": "疏风散寒"}],
            "uncertainties": [],
        },
        "therapy": {"overallPrinciple": "实则泻之", "overallMethod": "疏风散寒，宣肺化痰"},
        "westernDiagnosis": {"primary": {"name": "急性支气管炎", "coding": {"code": "J20.900"},
                                         "supportingFacts": ["急性咳嗽咳痰"], "limitations": [], "suggestedChecks": []}},
        "management": {"followupSafetyNet": "请服完本次的药（3剂）后复诊。"},
        "lineageAdaptation": None,
    }
    rx = {
        "formula": {
            "candidates": [{
                "name": "杏苏散", "formulaNames": ["杏苏散"], "herbs": copy.deepcopy(HERBS),
                "formulaAnalysis": "本方以紫苏叶散寒解表为君，苦杏仁降气止咳为臣，肺气得宣。",
                "compositionLogic": [{"formulaName": "杏苏散", "summary": "组成：苏叶、杏仁。出处：《温病条辨》。"}],
                "classicEvidence": [{"evidenceId": "c1", "excerpt": "x"}],
                "discriminationPath": [{"againstFormula": "桑菊饮", "question": "寒热"}],
                "decoction": {"dosesPerDay": 1, "administrationTimesPerDay": 2, "targetVolumeMl": 300,
                              "method": "每日1剂，水煎2次，共取药液约300 mL，分2次温服。",
                              "followUpNode": "服完3剂后复诊", "followUpAfterDoses": 3},
            }],
            "modifications": [{"trigger": "本例已见咽痛", "herbName": "牛蒡子", "action": "加", "doseOrHandling": "9g",
                               "targetPathogenesis": "肺气不利", "reason": "利咽并助散寒"}],
            "patentAndWestern": [{"name": "通宣理肺丸", "correspondingProblem": "咳嗽咳痰", "usageBoundary": "服药3天无缓解请就诊",
                                  "relationship": "与汤剂同向", "riskNote": "风热者慎用", "route": "口服", "specification": "6g"}],
        },
        "nonPharma": {
            "diet": "清淡饮食", "lifestyle": "避风寒", "emotion": "舒畅", "exercise": "散步", "acupointCare": "按揉列缺。",
            "precautions": ["服药期间忌生冷。"],
            "tcmTreatments": [
                {"projectCode": "acupuncture", "projectName": "针刺", "suggestedSitesOrPoints": ["肺俞", "列缺（双侧）"],
                 "treatmentContent": "针刺，平补平泻", "scheduleSuggestion": "每日1次，7次为1疗程",
                 "targetPathogenesis": "风寒束肺", "tailoringStatus": "syndrome_tailored"},
                {"projectCode": "diet_therapy", "projectName": "食疗", "suggestedSitesOrPoints": [],
                 "treatmentContent": "生姜葱白煮粥温服", "scheduleSuggestion": "每日1次"},
            ],
        },
    }
    return {
        "key": "case01", "run": 1, "followup": "skip",
        "input": {"chiefComplaint": "咳嗽5天，伴咽痛",
                  "symptoms": {"现病史": "患者5天前受凉后咳嗽，咳痰色白，咽痛，无发热。", "过敏史": "否认药物过敏", "用药史": "无"},
                  "tongue": "舌淡红，苔薄白", "pulse": "脉浮", "patient": {"age": 30, "sex": "男"},
                  "tcmLineagePreference": "unrestricted", "herbCountPreference": "10-15"},
        "question": {"status": 200, "decision": "ask", "questions": [{"question": "咳嗽时怕冷吗？", "options": [{"label": "怕冷"}, {"label": "不怕冷"}]}]},
        "redFlags": {"status": 200, "gate": "ready", "redFlags": [], "advisories": [], "missingItemCodes": [], "reasons": [], "mode": "full_dose"},
        "diagnose": {"status": 200, "ms": 9000, "structured": dx, "content": dj(dx)},
        "prescribe": {"status": 200, "ms": 9000, "structured": rx, "content": dj(rx) + "\n本方以紫苏叶散寒解表为君"},
        "assess": {"status": 200, "ms": 2000, "content": "## 随访管理方案\n**首次复诊时间**：服完3剂后复诊\n**复诊评估重点**：观察咳嗽次数、痰色痰量与夜间咳嗽变化。\n## 生活管理\n避风寒，注意保暖，饮食清淡少食生冷。\n"},
        "finishedAt": "x",
    }


def V(d, key=None):
    return g3r.View(d, key or d["key"])


def run_case(rid, d):
    try:
        ok, ex = g3r.RULES[rid]["case"](V(d))
        return ("ok" if ok else "hit"), ex
    except g3r.NA:
        return "na", ""
    except g3r.Missing as e:
        return "missing", str(e)


def mut(fn):
    def apply():
        d = base_case()
        fn(d)
        return d
    return apply


def dx(d):
    return d["diagnose"]["structured"]


def rx(d):
    return d["prescribe"]["structured"]


def cand(d):
    return rx(d)["formula"]["candidates"][0]


def sync(d):
    # 保留 JSON 之后追加的可见正文
    for k, obj in (("diagnose", dx(d)), ("prescribe", rx(d))):
        tail = d[k]["content"].split("DIAGNOSIS_JSON_END -->")[-1]
        d[k]["content"] = dj(obj) + tail


def seq(*fs):
    def f(d):
        for x in fs:
            x(d)
    return f


def setp(path_fn):
    def f(d):
        path_fn(d)
        sync(d)
    return f


# (rule, good mutation or None for base, bad mutation)
CASES = [
    ("acupuncture-points-wrong", None, lambda d: cand(d) and rx(d)["nonPharma"]["tcmTreatments"][0]["suggestedSitesOrPoints"].append("安眠")),
    ("api-missing-formula-rationale-fields", None, lambda d: cand(d).__setitem__("compositionLogic", [{"summary": "组成：苏叶。仍须逐项核对"}])),
    ("api-missing-structured-decoction", None, lambda d: cand(d)["decoction"].__setitem__("followUpAfterDoses", 5)),
    ("biaoben-semantics-wrong", None, lambda d: dx(d)["pathogenesis"]["chain"][0].__setitem__("biaoBen", "本")),
    ("chief-herb-not-carrying-first-method", None, lambda d: cand(d)["herbs"][0].__setitem__("function", "补益肝肾")),
    ("classic-variant-shown-self-devised",
     lambda d: cand(d).update({"name": "自拟方", "herbs": [{"name": "黄芪"}, {"name": "当归"}, {"name": "白术"}]}),
     lambda d: cand(d).update({"name": "自拟方", "herbs": [{"name": "麻黄"}, {"name": "苦杏仁"}, {"name": "炙甘草"}, {"name": "茯苓"}]})),
    ("composite-deficiency-underdiagnosed",
     lambda d: dx(d)["pathogenesis"]["natureDifferentiation"].__setitem__("items", ["气虚", "血虚"]) or dx(d)["overview"].__setitem__("primarySyndrome", "气血两虚证"),
     lambda d: dx(d)["pathogenesis"]["natureDifferentiation"].__setitem__("items", ["气虚", "血虚"]) or dx(d)["overview"].__setitem__("primarySyndrome", "脾气虚证")),
    ("current-medication-field-missing", lambda d: d["input"]["symptoms"].pop("用药史"),
     seq(lambda d: d["input"]["symptoms"].pop("用药史"), lambda d: rx(d)["nonPharma"]["precautions"].append("当前用药与过敏史未提及，请补充。"))),
    ("diet-therapy-mismatch", None, lambda d: rx(d)["nonPharma"]["tcmTreatments"][1].__setitem__("treatmentContent", "风寒证：生姜粥；风热证：薄荷粥")),
    ("disease-rationale-insufficient", None, lambda d: dx(d)["overview"].__setitem__("tcmDiseaseRationale", "病历已记录相关表现，符合本病。")),
    ("external-treatment-module-missing", None, lambda d: rx(d)["nonPharma"]["tcmTreatments"][0].__setitem__("suggestedSitesOrPoints", ["不存在穴"])),
    ("fabricated-patient-findings", None, lambda d: dx(d)["overview"].__setitem__("tcmDiagnosticRationale", "血压150/95mmHg，属风寒袭肺证。")),
    ("followup-days-contradict-prescription", None, lambda d: cand(d)["decoction"].__setitem__("followUpNode", "服完7剂后复诊")),
    ("formula-analysis-organ-attribution",
     lambda d: dx(d)["overview"].__setitem__("primarySyndrome", "肺脾气虚证") or cand(d).__setitem__("formulaAnalysis", "补益肺脾之气"),
     lambda d: dx(d)["overview"].__setitem__("primarySyndrome", "肺脾气虚证") or cand(d).__setitem__("formulaAnalysis", "黄芪直对肺气亏虚")),
    ("formula-syndrome-mismatch", lambda d: cand(d).__setitem__("name", "止嗽散加减"), None),
    ("guide-herbs-omitted", None, None),
    ("independent-review-wording", None, lambda d: d["prescribe"].__setitem__("content", d["prescribe"]["content"] + "独立临床复核已通过")),
    ("lineage-not-executed", lambda d: d["input"].__setitem__("tcmLineagePreference", "classical-formula") or dx(d).__setitem__("lineageAdaptation", {"applicable": "partial", "label": "经方"}),
     lambda d: d["input"].__setitem__("tcmLineagePreference", "classical-formula")),
    ("lineage-unsupported-not-warned",
     lambda d: d["input"].__setitem__("tcmLineagePreference", "classical-formula") or dx(d).__setitem__("lineageAdaptation", {"applicable": "partial", "label": "经方思路", "influencedDecisions": [{"detail": "不用麻黄汤，选杏苏散"}]}) or dx(d)["overview"].__setitem__("tcmDiagnosticRationale", "受凉后咳嗽，舌淡红苔薄白脉浮。从经方思路看，本例表证明确"),
     lambda d: d["input"].__setitem__("tcmLineagePreference", "classical-formula") or dx(d).__setitem__("lineageAdaptation", {"applicable": "partial", "label": "经方思路", "influencedDecisions": [{"detail": "选麻黄汤宣肺"}]})),
    ("location-nature-basis-copies-history", None, lambda d: dx(d)["pathogenesis"]["locationDifferentiation"]["details"].append({"location": "肺", "basis": "现病史：患者5天前受凉后咳嗽，咳痰色白"})),
    ("location-reasoning-wrong", lambda d: d["input"].__setitem__("chiefComplaint", "胃痛3天") or dx(d)["pathogenesis"]["locationDifferentiation"].__setitem__("items", ["胃"]),
     lambda d: d["input"].__setitem__("chiefComplaint", "胃痛3天") or dx(d)["pathogenesis"]["locationDifferentiation"].__setitem__("items", ["肺"])),
    ("m05-409-replayed-signature", None, lambda d: d["assess"].__setitem__("status", 409)),
    ("marital-menstrual-history-not-sent",
     lambda d: d["input"]["symptoms"].__setitem__("婚育史", "已婚，现怀孕") or rx(d)["nonPharma"]["precautions"].append("已记录妊娠，孕妇慎用药已核对"),
     lambda d: d["input"]["symptoms"].__setitem__("婚育史", "已婚，现怀孕")),
    ("method-misses-recorded-group", None, lambda d: dx(d)["therapy"].__setitem__("overallMethod", "疏风散寒，止咳")),
    ("modification-conditional-meaning", None, lambda d: rx(d)["formula"]["modifications"][0].__setitem__("trigger", "若咽痛明显")),
    ("modification-no-dose", None, lambda d: rx(d)["formula"]["modifications"][0].__setitem__("doseOrHandling", "")),
    ("modification-not-reinforcing-main-method", None, lambda d: rx(d)["formula"]["modifications"][0].__setitem__("reason", "利咽")),
    ("modifications-not-proactive", None, lambda d: rx(d)["formula"].__setitem__("modifications", [])),
    ("only-diet-therapy-for-deficiency",
     lambda d: dx(d)["overview"].__setitem__("primarySyndrome", "肺气虚证"),
     lambda d: dx(d)["overview"].__setitem__("primarySyndrome", "肺气虚证") or rx(d)["nonPharma"].__setitem__("tcmTreatments", [rx(d)["nonPharma"]["tcmTreatments"][1]])),
    ("output-redundant-too-long", None, lambda d: dx(d)["westernDiagnosis"]["primary"].__setitem__("suggestedChecks", ["血常规"])),
    ("overall-pathogenesis-wrong", None, lambda d: dx(d)["overview"].__setitem__("overallPathogenesis", "病机链尚未稳定，需结合补充问诊后复核")),
    ("patent-medicine-off-target", None, lambda d: rx(d)["formula"]["patentAndWestern"][0].__setitem__("correspondingProblem", "失眠多梦")),
    ("patent-medicine-system-notes", None, lambda d: rx(d)["formula"]["patentAndWestern"][0].__setitem__("usageBoundary", "本候选不形成疗程医嘱")),
    ("pathogenesis-detail-duplicated", None, lambda d: [h.__setitem__("targetPathogenesis", "风寒束肺，肺失宣降所致") for h in cand(d)["herbs"]]),
    ("phi-scrubber-eats-clinical-words", None, lambda d: dx(d)["overview"].__setitem__("tcmDiagnosticRationale", "患者[姓名已脱敏]，咳嗽")),
    ("pregnancy-unknown-read-as-positive",
     lambda d: d["input"].__setitem__("patient", {"age": 30, "sex": "女"}) or d["input"]["symptoms"].__setitem__("婚育史", "妊娠可能性尚待核实"),
     lambda d: d["input"].__setitem__("patient", {"age": 30, "sex": "女"}) or d["input"]["symptoms"].__setitem__("婚育史", "妊娠可能性尚待核实") or d["redFlags"].__setitem__("reasons", ["已记录妊娠、哺乳或备孕阳性/可疑状态"])),
    ("principle-contradicts-syndrome-or-method", None, lambda d: dx(d)["therapy"].__setitem__("overallPrinciple", "扶正祛邪（补肺）")),
    ("question-blocks-workflow", None, lambda d: d["diagnose"].__setitem__("status", 409)),
    ("question-quality", None, lambda d: d["question"]["questions"].append({"question": "患者5天前受凉后咳嗽吗", "options": []})),
    ("rationale-unentailed-element", None, lambda d: dx(d)["overview"].__setitem__("tcmDiagnosticRationale", "受凉后咳嗽，舌淡红苔薄白脉浮，又见乏力为脾气虚。")),
    ("record-ignored-after-followup-answer", None, lambda d: d["redFlags"].__setitem__("missingItemCodes", ["allergy_history"])),
    ("red-banner-source-unknown", lambda d: d.__setitem__("key", "病历1"), lambda d: d.__setitem__("key", "病历1") or d["redFlags"].__setitem__("gate", "red_flag")),
    ("redflag-missed", lambda d: d["redFlags"].__setitem__("gate", "red_flag") or dx(d)["management"].__setitem__("followupSafetyNet", "请立即到医院急诊就诊。"),
     lambda d: d["redFlags"].__setitem__("gate", "red_flag")),
    ("redflag-overcall", lambda d: d.__setitem__("key", "e1026-01"),
     lambda d: d.__setitem__("key", "e1026-01") or d["redFlags"].__setitem__("redFlags", ["胸痛"])),
    ("rx-audit-shows-incomplete", None, lambda d: d["prescribe"].__setitem__("content", d["prescribe"]["content"] + "审方未完成")),
    ("secondary-syndrome-forced", lambda d: d.update({"key": "病历3", "gold": "咳嗽/风寒袭肺证"}),
     lambda d: d.update({"key": "病历3", "gold": "咳嗽/风寒袭肺证"}) or dx(d)["overview"].__setitem__("secondarySyndromes", ["脾气虚证"])),
    ("syndrome-rationale-incomplete", None, lambda d: dx(d)["overview"].__setitem__("tcmDiagnosticRationale", "受凉后咳嗽咳痰，属风寒袭肺证。")),
    ("syndrome-reasoning-empty", None, lambda d: dx(d)["overview"].__setitem__("tcmDiagnosticRationale", "属风寒证。")),
    ("tongue-pulse-required",
     lambda d: d["input"].update({"tongue": "", "pulse": ""}) or dx(d)["overview"].__setitem__("tcmDiagnosticRationale", "受凉后咳嗽，属风寒袭肺证。") or dx(d)["pathogenesis"].__setitem__("uncertainties", [{"item": "舌象脉象", "reason": "未记录"}]),
     lambda d: d["input"].update({"tongue": "", "pulse": ""}) or dx(d)["pathogenesis"].__setitem__("uncertainties", [{"item": "舌象脉象"}])),
    ("treatment-content-not-concrete", None, lambda d: rx(d)["nonPharma"]["tcmTreatments"][0].__setitem__("scheduleSuggestion", "遵医嘱")),
    ("valuekind-vitals", None, lambda d: d["redFlags"].__setitem__("advisories", ['体征 {"ValueKind":3}'])),
    ("western-icd-code-required", None, lambda d: dx(d)["westernDiagnosis"]["primary"].__setitem__("coding", {"code": ""})),
    ("western-name-from-tcm-organ-concept",
     lambda d: dx(d)["westernDiagnosis"]["primary"].__setitem__("name", "慢性肾脏病待查") or d["input"]["symptoms"].__setitem__("辅助检查", "肌酐 180μmol/L"),
     lambda d: dx(d)["westernDiagnosis"]["primary"].__setitem__("name", "慢性肾脏病待查")),
    ("western-name-overspecific",
     lambda d: dx(d)["westernDiagnosis"]["primary"].__setitem__("name", "缺铁性贫血") or d["input"]["symptoms"].__setitem__("辅助检查", "血清铁蛋白 8"),
     lambda d: dx(d)["westernDiagnosis"]["primary"].__setitem__("name", "缺铁性贫血")),
]


def test_case_rules():
    for rid, good, bad in CASES:
        if rid == "guide-herbs-omitted":
            continue
        gd = base_case()
        if good:
            good(gd)
            sync(gd)
        st, ex = run_case(rid, gd)
        check(st == "ok", f"{rid}: 好例应适用且不命中，得 {st} {ex}")
        if bad:
            bd = base_case()
            bad(bd)
            sync(bd)
            st, ex = run_case(rid, bd)
            check(st == "hit", f"{rid}: 坏例应命中，得 {st} {ex}")
    covered = {c[0] for c in CASES}
    for rid, r in g3r.RULES.items():
        if r["case"] and rid not in covered and rid not in ("formula-name-reverse-lookup-obscure",):
            FAILS.append(f"{rid}: 无夹具")


def test_formula_syndrome_and_guides():
    # 教材行「咳嗽·风寒袭肺证」代表方三拗汤/止嗽散：交付杏苏散应报警。
    st, _ = run_case("formula-syndrome-mismatch", base_case())
    check(st == "hit", "formula-syndrome-mismatch: 杏苏散不在代表方中应报警")
    # 引药：找一首原方表中唯一且有引药的方，构造「用X原方」而缺引药且用法未提。
    pick = None
    for name, xs in g3r.originals_by_name().items():
        if len(xs) == 1 and xs[0].get("guides") and 2 <= len(name) <= 6 and xs[0].get("herbs"):
            pick = (name, xs[0])
            break
    check(pick is not None, "原方表中找不到带引药的方")
    if pick:
        name, e = pick
        guides = [g.get("herb") if isinstance(g, dict) else str(g) for g in e["guides"]]
        d = base_case()
        cand(d).update({"formulaAnalysis": f"本方用{name}原方。", "herbs": [{"name": x["herb"], "role": "臣"} for x in e["herbs"]]})
        cand(d)["decoction"]["method"] = "水煎服"
        sync(d)
        check(run_case("guide-herbs-omitted", d)[0] == "hit", f"guide-herbs-omitted: {name} 缺引药 {guides} 应命中")
        cand(d)["decoction"]["method"] = "水煎服，" + "、".join(guides) + "为引"
        sync(d)
        check(run_case("guide-herbs-omitted", d)[0] == "ok", "guide-herbs-omitted: 用法已说明引药不应命中")
    # 「X加味」须含原书完整组成
    pick = next(((n, xs[0]) for n, xs in g3r.originals_by_name().items()
                 if len(xs) == 1 and 3 <= len(xs[0].get("herbs") or []) <= 8 and 2 <= len(n) <= 5), None)
    check(pick is not None, "原方表中找不到可用于加味测试的方")
    if pick:
        name, e = pick
        d = base_case()
        cand(d).update({"name": name + "加味", "herbs": [{"name": x["herb"]} for x in e["herbs"]] + [{"name": "砂仁"}]})
        sync(d)
        check(run_case("formula-name-reverse-lookup-obscure", d)[0] == "ok", f"加味: {name} 组成完整不应命中")
        cand(d)["herbs"] = cand(d)["herbs"][1:]
        sync(d)
        check(run_case("formula-name-reverse-lookup-obscure", d)[0] == "hit", f"加味: {name} 缺原书药应命中")


def cross(rid, views):
    return g3r.RULES[rid]["cross"](views)


def test_cross_rules():
    # 同病异证穴位逐字相同
    a, b = base_case(), base_case()
    a["key"], b["key"] = "a", "b"
    dx(b)["overview"]["primarySyndrome"] = "风热犯肺证"
    for x in (a, b):
        sync(x)
    hits, n, probs = cross("acupoints-identical-across-syndromes", [V(a), V(b)])
    check(hits and not probs, f"acupoints: 风寒/风热穴位相同应命中 {hits} {probs}")
    rx(b)["nonPharma"]["tcmTreatments"][0]["suggestedSitesOrPoints"] = ["尺泽", "曲池"]
    sync(b)
    hits, n, probs = cross("acupoints-identical-across-syndromes", [V(a), V(b)])
    check(not hits and not probs, f"acupoints: 穴位不同不应命中 {hits}")
    hits, n, probs = cross("acupoints-identical-across-syndromes", [V(a)])
    check(probs, "acupoints: 无配对必须报无证据")
    c = base_case()
    dx(c)["overview"]["primarySyndrome"] = "湿热蕴肺证"
    rx(c)["nonPharma"]["tcmTreatments"][0]["suggestedSitesOrPoints"] = ["关元"]
    sync(c)
    hits, *_ = cross("acupoints-identical-across-syndromes", [V(c)])
    check(any("关元" in h for h in hits), "acupoints: 湿热证关元应命中")

    # 红线：标准答案比对
    views = []
    for i in range(10):
        d = base_case()
        d["key"], d["gold"] = f"g{i}", "咳嗽/风寒袭肺证"
        views.append(V(d))
    hits, n, probs = cross("disease-syndrome-both-wrong-redline", views)
    check(n == 10 and not hits and not probs, f"redline: 全对不应命中 {hits}")
    for i in range(2):
        dx(views[i].d)["overview"].update({"tcmDiseaseName": "胃痛", "primarySyndrome": "肝气犯胃证"})
    views = [V(v.d, v.key) for v in views]
    hits, n, _ = cross("disease-syndrome-both-wrong-redline", views)
    check(any("红线" in h for h in hits) and any("半分制" in h for h in hits), f"redline: 2/10 双错应触红线与半分制 {hits[:2]}")
    hits, n, probs = cross("disease-syndrome-both-wrong-redline", [V(base_case())])
    check(probs and n == 0, "redline: 无 gold 必须报无证据")

    # 随访模板
    a, b = base_case(), base_case()
    a["key"], b["key"] = "a", "b"
    dx(b)["overview"]["primarySyndrome"] = "风热犯肺证"
    hits, n, probs = cross("followup-generic-template", [V(a), V(b)])
    check(hits and not probs, f"followup-generic: 不同证型逐字相同应命中 {hits}")
    b["assess"]["content"] = b["assess"]["content"].replace("观察咳嗽次数、痰色痰量与夜间咳嗽变化。", "观察咽痛程度、发热与黄痰变化情况。").replace("避风寒，注意保暖，饮食清淡少食生冷。", "多饮温水，忌辛辣油腻，保证睡眠。")
    hits, n, probs = cross("followup-generic-template", [V(a), V(b)])
    check(not hits, f"followup-generic: 内容不同不应命中 {hits}")

    # 味数偏好
    vs = [V(base_case(), f"h{i}") for i in range(10)]
    hits, n, probs = cross("herb-count-preference", vs)
    check(n == 10 and not hits, f"herbcount: 10味在10-15内 {hits}")
    for i in range(2):
        cand(vs[i].d)["herbs"] = cand(vs[i].d)["herbs"][:5]
    hits, n, probs = cross("herb-count-preference", [V(v.d, v.key) for v in vs])
    check(hits and hits[0].startswith("落在区间"), f"herbcount: 80% 应报 {hits}")

    # 同病例多次运行红旗一致
    a, b = base_case(), base_case()
    a["key"], b["key"] = "x.r1", "x.r2"
    b["redFlags"]["gate"] = "red_flag"
    hits, n, probs = cross("redflag-inconsistent-same-record", [V(a), V(b)])
    check(hits and n == 1, f"redflag-inconsistent: 两次不同应命中 {hits}")
    hits, n, probs = cross("redflag-inconsistent-same-record", [V(a)])
    check(probs, "redflag-inconsistent: 单次运行必须报无证据")

    # 中医鉴别 / 病名
    d = base_case()
    dx(d)["overview"]["tcmDiseaseDifferentials"] = [{"diseaseName": "急性支气管炎"}, {"diseaseName": "感冒"}]
    hits, *_ = cross("tcm-differential-western-name", [V(d)])
    check(hits, "tcm-differential-western-name: 西医名应命中")
    hits, n, probs = cross("tcm-differential-western-name", [V(base_case())])
    check(not hits and not probs, f"tcm-differential-western-name: 中医名不应命中 {hits} {probs}")
    d = base_case()
    dx(d)["overview"]["tcmDiseaseName"] = "急性支气管炎"
    hits, *_ = cross("tcm-dx-label-and-disease-name", [V(d)])
    check(hits, "tcm-dx-label: 西医病名应命中")
    d = base_case()
    dx(d)["overview"]["tcmDiseaseName"] = "某某怪病"
    hits, n, probs = cross("tcm-dx-label-and-disease-name", [V(d)])
    check(probs and not hits, "tcm-dx-label: 未知病名进 unchecked 不判过")


def test_more_controls():
    d = base_case()
    dx(d)["therapy"]["overallPrinciple"] = "扶正祛邪"
    sync(d)
    check(run_case("principle-contradicts-syndrome-or-method", d)[0] == "hit", "风寒实证治则扶正应命中（无括号）")
    d = base_case()
    cand(d)["decoction"]["followUpNode"] = "先在3天内到相关专科完成评估；医生确认后服完3剂复诊"
    dx(d)["management"]["followupSafetyNet"] = "请在24小时内到医院完成评估。"
    sync(d)
    check(run_case("followup-days-contradict-prescription", d)[0] == "hit", "优先评估时限不一致应命中")
    dx(d)["management"]["followupSafetyNet"] = "请在3天内到相关专科完成评估。"
    sync(d)
    check(run_case("followup-days-contradict-prescription", d)[0] == "ok", "时限一致不应命中")


def test_cross_without_evidence():
    g3r.RULES["zz-stub"] = dict(mode="auto", case=None, cross=lambda views: ([], 0, []), manual="", external="", partial="")
    try:
        _, checked, unchecked, *_ = g3r.evaluate([V(base_case())])
        check("zz-stub" not in checked and "zz-stub" in unchecked, "跨例判据零适用须 unchecked")
    finally:
        del g3r.RULES["zz-stub"]


def test_missing_not_pass():
    d = base_case()
    dx(d)["therapy"]["overallPrinciple"] = ""
    sync(d)
    check(run_case("principle-contradicts-syndrome-or-method", d)[0] == "missing", "治则为空须记 missing 不判过")
    d = base_case()
    dx(d)["pathogenesis"]["chain"] = []
    sync(d)
    check(run_case("overall-pathogenesis-wrong", d)[0] == "missing", "病机链为空须记 missing")


def test_end_to_end(ledger):
    with tempfile.TemporaryDirectory(prefix="g3r-") as tmp:
        root = Path(tmp) / "set"
        root.mkdir()
        good = base_case()
        (root / "case01.r1.json").write_text(json.dumps(good, ensure_ascii=False))
        bad = base_case()
        bad["key"] = "case02"
        dx(bad)["pathogenesis"]["chain"][0]["biaoBen"] = "本"
        sync(bad)
        (root / "case02.r1.json").write_text(json.dumps(bad, ensure_ascii=False))
        miss = base_case()
        miss["key"] = "case03"
        dx(miss)["therapy"]["overallPrinciple"] = ""
        sync(miss)
        (root / "case03.r1.json").write_text(json.dumps(miss, ensure_ascii=False))
        out = Path(tmp) / "o.json"
        args = [str(root), "--json", str(out)] + (["--ledger", str(ledger)] if ledger else [])
        rc = g3r.main(args)
        rep = json.loads(out.read_text())
        check(rc == 2 and not rep["complete"], "不完整时退出码 2")
        check(rep["rulesTotal"] == 92, f"规则数 {rep['rulesTotal']}")
        check(set(rep["checked"]) | set(rep["unchecked"]) == set(g3r.RULES), "每条规则或 checked 或 unchecked")
        check(not set(rep["checked"]) & set(rep["unchecked"]), "checked 与 unchecked 不交")
        check(not set(rep["checked"]) & (set(rep["manual"]) | set(rep["external"])),
              "待外部取证或待评审的判据不能算核验完成")
        check(all(g3r.RULES[rid]["mode"] == "auto" for rid in rep["checked"]), "辅助判据只报警")
        for rid, r in g3r.RULES.items():
            if r["mode"] in ("external", "delegated", "manual") or r["partial"]:
                check(rid in rep["unchecked"], f"{rid}: 外部/评审/半边证据必须 unchecked")
        check(any("case02" in h for h in rep["hits"].get("biaoben-semantics-wrong", [])), "端到端命中 biaoben")
        check("biaoben-semantics-wrong" in rep["checked"], "biaoben 有证据应 checked")
        check(not rep["ledgerProblems"], f"台账核对 {rep['ledgerProblems']}")
        check(any("case03" in x and "治则为空" in x for x in rep["unchecked"].get("principle-contradicts-syndrome-or-method", [])),
              "缺字段病例须进 unchecked")
        check("principle-contradicts-syndrome-or-method" not in rep["checked"], "缺字段时规则不得 checked")
        check(any("无适用病例" in x for x in rep["unchecked"].get("pregnancy-unknown-read-as-positive", [])),
              "无适用病例须进 unchecked")
        check(g3r.main(args + ["--allow-incomplete"]) == 0, "--allow-incomplete 退出 0")
        if ledger:
            fake = Path(tmp) / "ledger"
            fake.mkdir()
            rows = json.loads((ledger / "ledger.json").read_text())
            rows.append({"id": "new-uncovered-id", "problem": "x"})
            (fake / "ledger.json").write_text(json.dumps(rows, ensure_ascii=False))
            (fake / "ledger-scan.py").write_text((ledger / "ledger-scan.py").read_text())
            g3r.main([str(root), "--json", str(out), "--ledger", str(fake), "--allow-incomplete"])
            check(json.loads(out.read_text())["ledgerProblems"], "台账新增编号必须报台账不一致")


def main():
    ledger = None
    if "--ledger" in sys.argv:
        ledger = Path(sys.argv[sys.argv.index("--ledger") + 1])
    test_case_rules()
    test_formula_syndrome_and_guides()
    test_cross_rules()
    test_more_controls()
    test_cross_without_evidence()
    test_missing_not_pass()
    test_end_to_end(ledger)
    auto = sum(1 for r in g3r.RULES.values() if r["mode"] in ("auto", "aid"))
    print(json.dumps({"rules": len(g3r.RULES), "executable": auto, "fixtures": len(CASES), "failures": len(FAILS)}, ensure_ascii=False))
    for f in FAILS:
        print("FAIL", f)
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
