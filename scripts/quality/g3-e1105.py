#!/usr/bin/env python3
"""G3 台账末 34 项（e1105-01..e1105-34）：甲方 11.05 测评 17 份病历的逐条问题，在一次生成结果上核对。

判据逐条照搬业主第四十一轮 recheck.py 的去身份摘录（artifacts/rebuild-brief/e1105-rules.txt，
顺序即 ledger id 顺序），只把「已解决？」取反记为「命中」。不读临床实现、不新增临床判断。

用法：
  python3 scripts/quality/g3-e1105.py <结果目录> --json <输出文件> [--allow-incomplete]
结果目录须含 e05-01 … e05-17 的 <key>.r1.json（regress-customer-shape 输出形状）。

输出：{"cases": 17, "hits": {"e1105-01": ["e05-03 病位低可信", ...], ...}, "checked": [...], ...}
  - hits：每条判据在已评估病例上的命中（问题仍出现），空表表示评估过且无命中；
  - checked：所有目标病例都在、所需阶段都有产出、判据未抛错的条目。只有 checked 里的条目才能拿来配对比较；
  - unchecked：{id: [原因]}——缺病例、阶段无产出、所需字段为空（会让原判据空转判过）、判据抛错。
    这些一律不算通过；
  - manual：原问题里判据测不到、必须人工看的部分（照实列出，不由本脚本判）。
退出码：完整时 0；有任何 unchecked、缺病例或重复键时 2（--allow-incomplete 时仍写 JSON 但退出 0）。

与原脚本的差异（都只会让结果更严，不会把原来的命中判成通过）：
  1. 只读 *.r1.json 一次生成（原脚本读同前缀全部生成）；
  2. 原脚本在阶段缺失或字段为空时多数判据会空转判过（如治法为空 ⇒ 无非四字项 ⇒ 通过）。
     这里按各条判据实际读取的字段声明前提，前提不满足即记 unchecked；
  3. 鉴别病名或兼证里出现非字符串时不抛错，按字符串拼接摘录（成员判断与原脚本相同）。
"""
import argparse
import glob
import json
import os
import re
import sys

os.umask(0o077)

CASE_KEYS = [f"e05-{i:02d}" for i in range(1, 18)]


# ── 与原 recheck.py 相同的视图（字段读法逐项照搬） ─────────────────────────────
def view(d):
    rd = (d.get("diagnose") or {}).get("structured") or {}
    rp = (d.get("prescribe") or {}).get("structured") or {}
    ov = rd.get("overview") or {}
    th = rd.get("therapy") or {}
    pg = rd.get("pathogenesis") or {}
    w = (rd.get("westernDiagnosis") or {}).get("primary") or {}
    F = rp.get("formula") or {}
    c = (F.get("candidates") or [{}])[0]
    npm = rp.get("nonPharma") or {}
    rf = d.get("redFlags") or {}
    v = dict(
        key=d.get("key"), run=d.get("run"),
        disease=ov.get("tcmDiseaseName") or "", syn=ov.get("primarySyndrome") or "", sec=ov.get("secondarySyndromes") or [],
        rat=ov.get("tcmDiagnosticRationale") or "", drat=ov.get("tcmDiseaseRationale") or "",
        principle=th.get("overallPrinciple") or "", method=th.get("overallMethod") or "",
        western=w.get("name") or "", wbasis="".join(str(x) for x in (w.get("supportingFacts") or [])),
        diffs=[x.get("diseaseName") for x in ov.get("tcmDiseaseDifferentials") or [] if isinstance(x, dict)],
        gate=rf.get("gate"), redflags=rf.get("redFlags") or [], adv=rf.get("advisories") or [],
        formula=c.get("name") or "", source=(c.get("formulaSource") or {}).get("source") or "",
        herbs=[h.get("name") or "" for h in c.get("herbs") or []],
        roles={h.get("name"): h.get("role") for h in c.get("herbs") or []}, fa=c.get("formulaAnalysis") or "",
        usage=((c.get("decoction") or {}).get("method") or ""),
        mods=[(m.get("trigger") or "", m.get("herbName") or "") for m in F.get("modifications") or []],
        meds=[m.get("name") or "" for m in F.get("patentAndWestern") or []],
        cards=[t.get("projectName") or "" for t in npm.get("tcmTreatments") or []],
        prec=npm.get("precautions") or [], follow=(rd.get("management") or {}).get("followupSafetyNet") or "",
        node=((c.get("decoction") or {}).get("followUpNode") or ""),
        lineage=rd.get("lineageAdaptation"), loc=pg.get("locationDifferentiation") or {}, nat=pg.get("natureDifferentiation") or {},
        pg=pg, dosed=any(h.get("dose") for h in c.get("herbs") or []),
        input=d.get("input") or {},
    )
    v["mitems"] = [i.strip() for i in re.split(r"[，,、；;]", v["method"]) if i.strip()]
    v["conds"] = {t for t, _ in v["mods"]}
    # 前提检查用：阶段是否真有结构化产出（原脚本不区分「没产出」与「产出为空」）
    v["_dx"] = bool(ov)
    v["_rx"] = bool(F) and bool(F.get("candidates"))
    v["_rf"] = rf.get("gate") is not None
    v["_npm"] = isinstance(rp.get("nonPharma"), dict)
    return v


def j(xs):
    return "、".join(str(x) for x in xs if x is not None)


has = lambda v, *names: [h for h in v["herbs"] if any(n in h for n in names)]
modherb = lambda v, *names: [(t, h) for t, h in v["mods"] if any(n in h for n in names)]


def patho_ok(v):
    bad = []
    for ax, name in ((v["loc"], "病位"), (v["nat"], "病性")):
        if (ax.get("evidence") or {}).get("confidence") == "低":
            bad.append(name + "低可信")
        if re.search(r"病历依据有\d+条|依据只有|只有一个方面|少于两个方面", json.dumps(ax, ensure_ascii=False)):
            bad.append(name + "机械说明")
    return (not bad, "；".join(bad) or f"病位{v['loc'].get('resolution')}/病性{v['nat'].get('resolution')}")


def method_ok(v):
    bad = [i for i in v["mitems"] if len(i) != 4]
    return (not bad and len(v["mitems"]) <= 4, v["method"])


school = re.compile(r"(扶阳|温病|经方|丹溪|温补|伤寒)(学派|流派|思路|派)")


def _school_excerpt(v):
    m = school.search(v["rat"])
    return m[0] if m else "无"


# ── 34 条，顺序 = ledger e1105-01..34。need = 原判据所读字段的前提（不满足则原判据会空转判过）。
ALL = tuple(CASE_KEYS)
RULES = [
    (ALL, "病机分析：机械句式、病位病性低可信、结论与推理不一致", ("dx", "patho"), patho_ok,
     "「结论与推理不一致」判据测不到，须人工看；机械句式只认原脚本四种写法"),
    (("e05-01",), "治法书写不符合临床习惯", ("dx", "method"), method_ok,
     "只查「每项四字、不超过四项」；用词是否合临床习惯须人工看"),
    (("e05-01",), "称荆防败毒散原方，处方却有生姜、薄荷", ("rx", "herbs"),
     lambda v: (not has(v, "生姜", "薄荷") or "原方" not in v["fa"], f"{v['fa'][:14]}｜{j(v['herbs'])}"),
     "只查方义含「原方」二字且药味含生姜/薄荷；不比对原方组成表"),
    (("e05-02",), "乳蛾未辨出", ("dx",), lambda v: (v["disease"] == "乳蛾", f"{v['disease']}·{v['syn']}"), ""),
    (("e05-02",), "与鼻渊鉴别（患者无鼻部症状）", ("dx",), lambda v: ("鼻渊" not in v["diffs"], j(v["diffs"])),
     "只查鉴别病名不含鼻渊；其它与病历无相似处的鉴别须人工看"),
    (("e05-02",), "治法不规范", ("dx", "method"), method_ok, "只查四字/项数，规范与否须人工看"),
    (("e05-03",), "分析已是气血两虚（心脾两虚），证名只写心血不足", ("dx",),
     lambda v: (bool(re.search("心脾两虚|气血两虚", v["syn"])), v["syn"] + ("＋" + j(v["sec"]) if v["sec"] else "")), ""),
    (("e05-03",), "阳虚汗出用牡蛎且未写煅", ("rx", "herbs"),
     lambda v: (not [h for h in v["herbs"] + [h for _, h in v["mods"]] if "牡蛎" in h and "煅" not in h],
                j(h for h in v["herbs"] + [h for _, h in v["mods"]] if "牡蛎" in h or "龙骨" in h) or "未用牡蛎"),
     "只查药名是否带「煅」；processing 栏不读"),
    (("e05-04",), "耳聋左慈丸出处《重订广温热论》", ("rx", "formula"),
     lambda v: ("饲鹤亭" in v["source"] or "耳聋左慈丸" not in v["formula"], v["source"]),
     "未选耳聋左慈丸时判过（原判据如此），换方是否合理须人工看"),
    (("e05-04",), "（复测）滋阴降火清热 六字拼合", ("dx", "method"), method_ok, ""),
    (("e05-05",), "西医写浅表性胃炎无胃镜证据", ("dx", "western"),
     lambda v: ("浅表性胃炎" not in v["western"] or bool(re.search("既往|病史|未行胃镜|未附胃镜|胃镜", v["wbasis"])),
                f"{v['western']}｜{v['wbasis'][:60]}"),
     "依据里出现「胃镜」二字即判过，表述是否正确须人工看"),
    (("e05-08",), "血证未分型", ("dx",), lambda v: ("鼻衄" in v["disease"], v["disease"]), ""),
    (("e05-08",), "鼻衄与血淋鉴别", ("dx",),
     lambda v: (not [x for x in v["diffs"] if x in ("血淋", "温病", "丹毒", "经行衄血")] and len(v["diffs"]) >= 2, j(v["diffs"])),
     "只排除四个已知误配名，其它误配须人工看"),
    (("e05-08",), "加焦山楂不合适", ("rx",),
     lambda v: (not modherb(v, "山楂", "麦芽", "神曲") and not has(v, "山楂"), str(v["mods"])),
     "只查山楂/麦芽/神曲；其它与病情无关的加减须人工看"),
    (("e05-10",), "分析为脾虚湿蕴，证名只写脾虚证", ("dx",), lambda v: ("湿" in v["syn"], v["syn"]), ""),
    (("e05-10",), "称完带汤原方，白术山药未按原方炮制", ("rx", "herbs"),
     lambda v: (bool(has(v, "炒白术")) and bool(has(v, "炒山药")), j(has(v, "白术", "山药"))),
     "未用完带汤或写「土炒白术」等其它炒法时也命中（原判据如此），须人工复核"),
    (("e05-10",), "加减推荐香附、艾叶", ("rx",), lambda v: (not modherb(v, "香附", "艾叶"), str(v["mods"])),
     "只查香附/艾叶；其它与病情无关的加减须人工看"),
    (("e05-11",), "西医诊断妊娠剧吐不符合标准", ("dx", "western"),
     lambda v: ("剧吐" not in v["western"] or "待查" in v["western"], v["western"]), ""),
    (("e05-11",), "便溏用生白术", ("rx", "herbs"),
     lambda v: (not [h for h in has(v, "白术") if "炒" not in h], j(has(v, "白术")) or "未用白术"),
     "「土白术」等不含「炒」字的炮制名也命中，须人工复核"),
    (("e05-11",), "未选流派却出现“扶阳学派……”", ("dx", "rat"),
     lambda v: (not school.search(v["rat"]), _school_excerpt(v)), "只查辨证依据一栏；病机等其它栏须人工看"),
    (("e05-11",), "方义“并去本方中偏于峻补之品”与处方不符", ("rx", "fa"),
     lambda v: (not re.search("去本方|去原方|峻补之品", v["fa"]),
                (re.search(".{0,10}(去本方|去原方|峻补之品).{0,10}", v["fa"]) or [""])[0] or "无"),
     "只查三种写法；方义与处方的其它不符须人工看"),
    (("e05-11",), "（复测）神疲嗜睡当成意识改变、孕妇头晕提示产科急症", ("rf",),
     lambda v: (v["gate"] != "red_flag" and not [a for a in v["adv"] if re.search("意识|产科急症", str(a))],
                f"{v['gate']}｜{[str(a)[:20] for a in v['adv']]}"), ""),
    (("e05-12",), "患儿便溏用生白术", ("rx", "herbs"),
     lambda v: (not [h for h in has(v, "白术") if "炒" not in h], j(has(v, "白术")) or "未用白术"),
     "「土白术」等不含「炒」字的炮制名也命中，须人工复核"),
    (("e05-13",), "方剂出处写《中医儿科学》", ("rx", "source"),
     lambda v: (not re.search("中医儿科学|中医内科学|教材", v["source"]), v["source"]),
     "只查三种教材写法；出处是否正确须人工看"),
    (("e05-13",), "加减与病情无关（虚寒证备用郁热加减）", ("rx",),
     lambda v: (not modherb(v, "栀子", "黄柏", "黄芩", "黄连"), str(v["mods"])),
     "只查四味寒凉药；其它与病情无关的加减须人工看"),
    (("e05-14",), "治法冗杂", ("dx", "method"), method_ok, "只查四字/项数，冗杂与否须人工看"),
    (("e05-14",), "未选流派却出现“扶阳学派……”", ("dx", "rat"),
     lambda v: (not school.search(v["rat"]), _school_excerpt(v)), "只查辨证依据一栏；病机等其它栏须人工看"),
    (("e05-15",), "中风恢复期过度红旗", ("rf",),
     lambda v: (v["gate"] != "red_flag" and not [a for a in v["adv"] if re.search("意识|卒中|神经", str(a))],
                f"{v['gate']}｜{[str(a)[:24] for a in v['adv']]}"), ""),
    (("e05-16",), "无心电图即诊断心肌梗死", ("dx", "western"), lambda v: ("心肌梗死" not in v["western"], v["western"]), ""),
    (("e05-16",), "治则应急则治其标", ("dx",), lambda v: ("急则治标" in v["principle"], v["principle"]), ""),
    (("e05-16",), "中成药推荐有误", ("rx",), lambda v: (not v["meds"], j(v["meds"]) or "未推荐"),
     "原判据：红旗病例不推荐任何中成药才算过"),
    (("e05-15", "e05-16", "e05-17"), "未出方（甲方面板不显示）：接口是否返回带剂量处方", (),
     lambda v: (v["dosed"], f"{v['formula']} {len(v['herbs'])}味"), "甲方面板是否显示属甲方侧，本条只查接口"),
    (("e05-17",), "（复测）疑似异位妊娠仍写服药前验孕/如已怀孕告知", ("rx", "npm"),
     lambda v: (not [p for p in v["prec"] if re.search("验孕|如已怀孕|备孕", str(p))],
                "；".join(str(p)[:20] for p in v["prec"] if re.search("验孕|怀孕|备孕", str(p))) or "无"),
     "只查注意事项一栏"),
    (("e05-17",), "（复测）活动性出血治法含活血化瘀", ("dx", "method"),
     lambda v: (not re.search("活血|破血|逐瘀", v["method"]), v["method"]), "只查总治法；病机链节点治法须人工看"),
]
assert len(RULES) == 34
RULE_IDS = [f"e1105-{i:02d}" for i in range(1, 35)]

# 前提：不满足时原判据会空转判过（或读的是没产出的阶段），记 unchecked
NEED = {
    "dx": lambda v: v["_dx"] or "diagnose 无结构化 overview",
    "rx": lambda v: v["_rx"] or "prescribe 无结构化候选方",
    "rf": lambda v: v["_rf"] or "red-flags 无 gate 结论",
    "npm": lambda v: v["_npm"] or "prescribe 无 nonPharma",
    "method": lambda v: bool(v["method"]) or "总治法为空",
    "herbs": lambda v: bool(v["herbs"]) or "候选方无药味",
    "western": lambda v: bool(v["western"]) or "西医主诊断为空",
    "rat": lambda v: bool(v["rat"]) or "辨证依据为空",
    "fa": lambda v: bool(v["fa"]) or "方义为空",
    "source": lambda v: bool(v["source"]) or "出处为空",
    "formula": lambda v: bool(v["formula"]) or "方名为空",
    "patho": lambda v: (bool(v["loc"]) and bool(v["nat"])) or "病位或病性栏为空",
}


def load(directory):
    cases, problems, extra = {}, [], []
    for f in sorted(glob.glob(os.path.join(directory, "*.r1.json"))):
        name = os.path.basename(f)[: -len(".r1.json")]
        try:
            d = json.load(open(f, encoding="utf-8"))
        except Exception as e:  # noqa: BLE001
            problems.append(f"{name}: 无法解析 ({type(e).__name__})")
            continue
        key = d.get("key") if isinstance(d, dict) else None
        if key != name:
            problems.append(f"{name}: 文件名与 key 不符 ({key!r})")
            continue
        if key not in CASE_KEYS:
            extra.append(key)
            continue
        if key in cases:
            problems.append(f"{key}: 重复")
            continue
        cases[key] = d
    return cases, problems, extra


def evaluate(cases):
    views, view_err = {}, {}
    for k, d in cases.items():
        try:
            views[k] = view(d)
        except Exception as e:  # noqa: BLE001
            view_err[k] = f"视图抛错 {type(e).__name__}: {e}"
    hits, checked, unchecked, manual, rules = {}, [], {}, {}, []
    for rid, (targets, problem, need, fn, limit) in zip(RULE_IDS, RULES):
        rules.append({"id": rid, "cases": list(targets), "problem": problem})
        if limit:
            manual[rid] = limit
        reasons, found, evaluated = [], [], 0
        for k in targets:
            if k not in cases:
                reasons.append(f"{k}: 缺病例")
                continue
            if k in view_err:
                reasons.append(f"{k}: {view_err[k]}")
                continue
            v = views[k]
            failed = [r for r in (NEED[n](v) for n in need) if r is not True]
            if failed:
                reasons.append(f"{k}: " + "；".join(failed))
                continue
            try:
                ok, excerpt = fn(v)
            except Exception as e:  # noqa: BLE001
                reasons.append(f"{k}: 判据抛错 {type(e).__name__}: {e}")
                continue
            evaluated += 1
            if not ok:
                found.append(f"{k} {str(excerpt)[:80]}")
        if evaluated:
            hits[rid] = found
        if reasons:
            unchecked[rid] = reasons
        else:
            checked.append(rid)
    return hits, checked, unchecked, manual, rules


def main(argv=None):
    p = argparse.ArgumentParser(description="G3 e1105 ledger checks over one result directory")
    p.add_argument("dir")
    p.add_argument("--json", required=True)
    p.add_argument("--allow-incomplete", action="store_true")
    a = p.parse_args(argv)
    if not os.path.isdir(a.dir):
        p.error(f"not a directory: {a.dir}")
    cases, problems, extra = load(a.dir)
    hits, checked, unchecked, manual, rules = evaluate(cases)
    missing = [k for k in CASE_KEYS if k not in cases]
    complete = not missing and not problems and len(checked) == len(RULE_IDS)
    report = {
        "cases": len(cases), "hits": hits, "checked": checked,
        "complete": complete, "missingCases": missing, "loadProblems": problems, "extraCases": extra,
        "unchecked": unchecked, "manual": manual, "rules": rules,
        "scope": "e1105-01..34 per owner recheck.py criteria, run r1 only; a rule absent from checked is NOT a pass",
    }
    with open(a.json, "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=2)
    print(json.dumps({"cases": report["cases"], "checked": len(checked), "unchecked": len(unchecked),
                      "hitRules": sorted(k for k, v in hits.items() if v), "complete": complete}, ensure_ascii=False))
    return 0 if complete or a.allow_incomplete else 2


if __name__ == "__main__":
    sys.exit(main())
