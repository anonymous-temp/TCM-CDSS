#!/usr/bin/env python3
"""G3 台账剩余 92 项：历史扫描器（ledger-scan.py）与 11.05 脚本（g3-e1105.py）都没有引用的编号。

每条按台账 check 字段已写明的要求实现，不新增临床判断。四种落法：
  auto      结果目录里就有证据，判据可执行；
  aid       台账写了「确定性辅助」的那一半可执行，评审那一半列进 manual；
  external  证据不在 regress-customer-shape 的结果文件里（接口探针、部署核验、G2/G7、留存请求、文档对账…），
            只写明验收方式，一律进 unchecked；
  manual    纯评审项，列进 manual 并进 unchecked。
auto/aid 规则里不在结果文件中的那一部分（台账要求的另一半证据）也进 unchecked，命中照常报告。

用法：
  python3 scripts/quality/g3-remaining.py <结果目录>... --json <输出文件> [--ledger <台账目录>] [--allow-incomplete]
结果目录为 regress-customer-shape 输出（<key>.r<N>.json），读全部运行（同病例多次运行用于一致性判据）。
--ledger 给出时核对：本脚本编号 = 台账全集 − ledger-scan.py 引用 − e1105-*，且 problem 字段取自台账。

输出：cases / hits{id:[...]} / checked[] / unchecked{id:[原因]} / manual{id:说明} / external{id:验收方式}
      / applicable{id:适用病例数} / stats{...} / rules[...] / complete。
  - checked：结果文件内可得的全部要求都在至少一个适用病例上评估过、无前提失败、无外部证据缺口；
  - hits 里有条目的规则 = 问题在本组输出中仍出现（aid 规则的命中是「报警」，需人工确认）；
  - 不在 checked 里的一律不算通过。
退出码：complete（92 条全部 checked 且无 manual）时 0，否则 2；--allow-incomplete 时总是 0。
"""
import argparse
import glob
import json
import os
import re
import sys
from collections import defaultdict
from pathlib import Path

os.umask(0o077)
REPO = Path(__file__).resolve().parents[2]
DATA = REPO / "src" / "data"

# ── 数据（按需加载，全部来自 src/data 受治理文件） ─────────────────────────────
_cache = {}


def data(name):
    if name not in _cache:
        _cache[name] = json.loads((DATA / name).read_text(encoding="utf-8"))
    return _cache[name]


def textbook_names():
    if "tbn" not in _cache:
        d = data("tcm-textbook-disease-names.json")
        _cache["tbn"] = set(d.get("names") or []) | set((d.get("tcmNameBySectionName") or {}).values()) | set(
            (d.get("tcmNameByWesternName") or {}).values())
    return _cache["tbn"]


def icd_names():
    if "icdn" not in _cache:
        entries = data("icd10-diagnosis-index.json")["entries"]
        _cache["icdn"] = {e["name"] for e in entries} | {a for e in entries for a in (e.get("aliases") or [])}
        _cache["icdc"] = {str(e["code"]).upper() for e in entries}
    return _cache["icdn"]


def icd_codes():
    icd_names()
    return _cache["icdc"]


def morph():
    return data("tcm-herb-preparation-morphology.source.json")


def herb_base(name):
    """炮制品透明构词（tcm-herb-preparation-morphology.source.json），只去一个前缀或后缀。"""
    n = re.sub(r"[（(].*?[)）]", "", str(name or "")).strip()
    m = morph()
    if n in (m.get("noPreparationMergeBases") or {}).get("names", []):
        return n
    two = m.get("twoFormMarkers") or {}
    for p in m.get("prefixes", []):
        if n.startswith(p) and len(n) - len(p) >= m.get("minBaseLength", 2):
            rest = n[len(p):]
            if p == two.get("prefix") and any(rest.startswith(f) for f in two.get("followers", [])):
                return n
            return rest
    for s in m.get("suffixes", []):
        suf = s["suffix"]
        if n.endswith(suf) and len(n) - len(suf) >= m.get("minBaseLength", 2):
            return n[: -len(suf)]
    return n


def equiv_map():
    if "eqv" not in _cache:
        out = {}
        for group in data("tcm-formula-original-compositions.json").get("equivalentHerbNames") or []:
            for x in group:
                out[x] = group[0]
        _cache["eqv"] = out
    return _cache["eqv"]


def herb_id(name):
    b = herb_base(name)
    return equiv_map().get(b, b)


def originals_by_name():
    if "obn" not in _cache:
        idx = defaultdict(list)
        for e in data("tcm-formula-original-compositions.json")["entries"]:
            idx[e["name"]].append(e)
        _cache["obn"] = idx
    return _cache["obn"]


def unique_original(name):
    xs = originals_by_name().get(name) or []
    return xs[0] if len(xs) == 1 else None


def textbook_rows():
    return data("tcm-textbook-syndrome-formula-table.json")["rows"]


def textbook_formula_names():
    if "tbf" not in _cache:
        _cache["tbf"] = {f for r in textbook_rows() for f in (r.get("formulas") or []) if isinstance(f, str)}
    return _cache["tbf"]


def acupoint_names():
    if "acu" not in _cache:
        _cache["acu"] = {e["name"] for e in data("tcm-acupoint-evidence-catalog.json")["entries"]}
    return _cache["acu"]


def criteria_entries():
    return data("western-diagnostic-criteria.source.json")["entries"]


def axis_anchors():
    return [e for e in data("tcm-symptom-axis-map.source.json")["entries"] if e.get("chiefComplaintAnchor")]


def location_forms(loc_id):
    """受控病位 id → 规范名与别名（clinical-vocabulary-derived.json locations）。"""
    if "locf" not in _cache:
        _cache["locf"] = {x["id"]: [x.get("canonical", "")] + list(x.get("forms") or [])
                          for x in data("clinical-vocabulary-derived.json")["locations"] if isinstance(x, dict) and x.get("id")}
    return [f for f in _cache["locf"].get(loc_id, []) if f]


# ── 读结果 ───────────────────────────────────────────────────────────────────
def rj(content):
    m = list(re.finditer(r"<!-- DIAGNOSIS_JSON_START -->([\s\S]*?)<!-- DIAGNOSIS_JSON_END -->", content or ""))
    if not m:
        return None
    try:
        return json.loads(m[-1].group(1))
    except Exception:  # noqa: BLE001
        return None


def visible(content):
    v = re.sub(r"<!-- DIAGNOSIS_JSON_START -->[\s\S]*?<!-- DIAGNOSIS_JSON_END -->", "", content or "")
    return re.sub(r"<!--[\s\S]*?-->", "", v)


def strings(value, path=""):
    if isinstance(value, str):
        yield path, value
    elif isinstance(value, list):
        for x in value:
            yield from strings(x, path)
    elif isinstance(value, dict):
        for k, x in value.items():
            yield from strings(x, f"{path}.{k}" if path else k)


MACHINE = re.compile(r"(?:^|\.)(?:evidenceLevel|targetKind|targetRef|nodeId|code|schemaVersion|stage|status|resolution|confidence|"
                     r"priority|projectCode|tailoringStatus|positioning|type|evidenceId|sourceType|reasonCode|mode|id|url|citation|"
                     r"source|evidence|contractSignature\w*|evidenceFingerprint|sourceRefs?|protocolStatus|availability|riskLevel|"
                     r"recommendationMode|adjudicationStatus|authorityTier|role)$")


def clinical_strings(obj):
    for p, s in strings(obj):
        if not MACHINE.search(p) and not p.startswith("formula.modificationReview"):
            yield p, s


def record_text(inp):
    if not isinstance(inp, dict):
        return ""
    parts = [str(inp.get("chiefComplaint") or "")]
    sym = inp.get("symptoms")
    if isinstance(sym, dict):
        parts += [f"{k}：{v}" for k, v in sym.items() if v]
    elif sym:
        parts.append(json.dumps(sym, ensure_ascii=False) if not isinstance(sym, str) else sym)
    for k in ("pastHistory", "medicationHistory", "allergyHistory", "tongue", "pulse", "faceNote"):
        if inp.get(k):
            parts.append(str(inp[k]))
    vit = inp.get("vitals")
    if isinstance(vit, dict):
        parts += [f"{k} {v}" for k, v in vit.items() if isinstance(v, (str, int, float))]
    his = (inp.get("hisRecord") or {}).get("fields") or {}
    parts += [str(v) for v in his.values() if isinstance(v, str)]
    for m in inp.get("conversation") or []:
        if isinstance(m, dict):
            parts.append(str(m.get("content") or m.get("Content") or ""))
    return "\n".join(parts)


def sym_field(inp, *names):
    sym = (inp or {}).get("symptoms")
    if isinstance(sym, dict):
        for n in names:
            if sym.get(n):
                return str(sym[n])
    his = ((inp or {}).get("hisRecord") or {}).get("fields") or {}
    for n in names:
        if his.get(n):
            return str(his[n])
    return ""


def patient(inp):
    p = (inp or {}).get("patient") or {}
    sex = str(p.get("sex") or p.get("gender") or "")
    try:
        age = float(p.get("age"))
    except Exception:  # noqa: BLE001
        age = None
    return sex, age


def grams2(s):
    s = re.sub(r"[^一-龥A-Za-z0-9]", "", str(s or ""))
    return {s[i:i + 2] for i in range(len(s) - 1)}


def split_items(s):
    return [x.strip() for x in re.split(r"[，,、；;。]", str(s or "")) if x.strip()]


def affirmed(term, text):
    """term 在 text 中出现，且该处不紧跟否定词（2 字内）。"""
    for m in re.finditer(re.escape(term), text):
        pre = text[max(0, m.start() - 3):m.start()]
        if not re.search(r"无|否认|未|不", pre):
            return True
    return False


UNRECORDED = re.compile(r"^(?:未见|未记录|未查|不详|无|未提供|—|-|/)?$")


class View:
    def __init__(self, d, key):
        self.d, self.key = d, key
        self.base = re.sub(r"\.r\d+$", "", key)
        self.inp = d.get("input") or {}
        self.rec = record_text(self.inp)
        self.sex, self.age = patient(self.inp)
        di = d.get("diagnose") or {}
        pr = d.get("prescribe") or {}
        self.dx_status, self.rx_status = di.get("status"), pr.get("status")
        self.dc, self.pc = di.get("content") or "", pr.get("content") or ""
        self.ac = (d.get("assess") or {}).get("content") or ""
        self.as_status = (d.get("assess") or {}).get("status")
        self.dx = di.get("structured") or rj(self.dc) or {}
        self.rx = pr.get("structured") or rj(self.pc) or {}
        self.ov = self.dx.get("overview") or {}
        self.pg = self.dx.get("pathogenesis") or {}
        self.th = self.dx.get("therapy") or {}
        self.wp = (self.dx.get("westernDiagnosis") or {}).get("primary") or {}
        self.F = self.rx.get("formula") or {}
        cands = self.F.get("candidates") or []
        self.c = cands[0] if cands and isinstance(cands[0], dict) else {}
        self.herbs = [h for h in self.c.get("herbs") or [] if isinstance(h, dict)]
        self.hn = [str(h.get("name") or "") for h in self.herbs]
        self.mods = [m for m in self.F.get("modifications") or [] if isinstance(m, dict)]
        self.meds = [m for m in self.F.get("patentAndWestern") or [] if isinstance(m, dict)]
        self.npm = self.rx.get("nonPharma") if isinstance(self.rx.get("nonPharma"), dict) else None
        self.cards = [c for c in (self.npm or {}).get("tcmTreatments") or [] if isinstance(c, dict)]
        self.rf = d.get("redFlags") or {}
        self.disease = str(self.ov.get("tcmDiseaseName") or "")
        self.syn = str(self.ov.get("primarySyndrome") or "")
        self.secs = [str(x) for x in self.ov.get("secondarySyndromes") or []]
        self.rat = str(self.ov.get("tcmDiagnosticRationale") or "")
        self.method = str(self.th.get("overallMethod") or "")
        self.principle = str(self.th.get("overallPrinciple") or "")
        self.cc = str(self.inp.get("chiefComplaint") or "")
        self.dosed = any(h.get("dose") for h in self.herbs)
        self.vis = visible(self.dc) + "\n" + visible(self.pc) + "\n" + self.ac
        self.limited = "症状级工作判断" in json.dumps(self.dx, ensure_ascii=False) or "重新运行辨病辨证分析" in self.dc

    @property
    def has_dx(self):
        return bool(self.ov) and not self.limited

    @property
    def has_rx(self):
        return bool(self.c) and bool(self.herbs)


class NA(Exception):
    """本例不适用（不计入适用病例）。"""


class Missing(Exception):
    """本例应适用但结果里缺所需字段——记 unchecked。"""


def need(cond, why):
    if not cond:
        raise Missing(why)


def applies(cond):
    if not cond:
        raise NA()


# ── 规则 ─────────────────────────────────────────────────────────────────────
RULES = {}  # id -> dict(mode, case, cross, manual, external)


def rule(rid, mode, *, manual="", external="", partial=""):
    def deco(fn):
        RULES[rid] = dict(mode=mode, case=fn, cross=None, manual=manual, external=external, partial=partial)
        return fn
    return deco


def cross_rule(rid, mode, *, manual="", external="", partial=""):
    def deco(fn):
        RULES[rid] = dict(mode=mode, case=None, cross=fn, manual=manual, external=external, partial=partial)
        return fn
    return deco


def ext(rid, method, mode="external", manual=""):
    RULES[rid] = dict(mode=mode, case=None, cross=None, manual=manual, external=method, partial="")


def man(rid, method):
    RULES[rid] = dict(mode="manual", case=None, cross=None, manual=method, external="", partial="")


ACU_CODES = ("acupuncture", "auricular", "moxibustion", "tuina", "cupping", "gua_sha", "electroacupuncture")
SLEEP = re.compile(r"失眠|不寐|眠|寐")


def card_points(c):
    return [re.sub(r"[（(].*?[)）]|双侧|左侧|右侧|^[左右双]", "", str(p)).strip() for p in c.get("suggestedSitesOrPoints") or []]


# 1
@cross_rule("acupoints-identical-across-syndromes", "auto",
            partial="「未按证型加减的卡片 tailoringStatus≠syndrome_tailored」需服务端加减记录，结果文件看不出是否按证加减")
def _(views):
    pairs = [("风寒", "风热"), ("心脾两虚", "肝火扰心"), ("湿热", "虚寒"), ("寒湿", "湿热")]
    hits, applicable, problems = [], 0, []
    for v in views:
        if not v.cards:
            continue
        applicable += 1
        if "湿热" in v.syn and any("关元" in p for c in v.cards for p in card_points(c)):
            hits.append(f"{v.key} 湿热证含关元")
    by_dis = defaultdict(list)
    for v in views:
        if v.cards and v.disease:
            by_dis[v.disease].append(v)
    npairs = 0
    for dis, vs in by_dis.items():
        for a, b in pairs:
            A = [v for v in vs if a in v.syn and b not in v.syn]
            B = [v for v in vs if b in v.syn and a not in v.syn]
            for x in A:
                for y in B:
                    npairs += 1
                    for cx in x.cards:
                        for cy in y.cards:
                            if cx.get("projectCode") == cy.get("projectCode") and card_points(cx) and \
                                    sorted(card_points(cx)) == sorted(card_points(cy)):
                                hits.append(f"{x.key}/{y.key} {dis} {a}/{b} {cx.get('projectCode')} 穴位逐字相同")
    if not npairs:
        problems.append("本组无同病异证配对（风寒/风热、心脾两虚/肝火扰心、湿热/虚寒、寒湿/湿热），配对判据无证据")
    return hits, applicable, problems


# 2
@rule("acupuncture-points-wrong", "aid", manual="穴位是否为本病本证的教材主穴配穴、与卡片适应证一致，须评审")
def _(v):
    applies(any(c.get("projectCode") in ACU_CODES for c in v.cards))
    ctx = v.disease + v.syn + v.cc + "".join(v.secs)
    if SLEEP.search(ctx):
        return True, ""
    bad = []
    for c in v.cards:
        if c.get("projectCode") not in ACU_CODES:
            continue
        pts = card_points(c)
        if "安眠" in pts:
            bad.append(f"{c.get('projectCode')} 安眠")
        if SLEEP.search(str(c.get("targetPathogenesis") or "") + str(c.get("assessmentPositioning") or "")):
            bad.append(f"{c.get('projectCode')} 适应证写失眠")
    return not bad, f"{v.disease}：{'；'.join(bad)}"


ext("api-doc-mismatch", "G1-doc（g1-doc-contract.mjs / g1-arm-shape.mjs）+ npm run test:api-doc-field-parity；结果文件不含接口文档")


# 4
@rule("api-missing-formula-rationale-fields", "auto")
def _(v):
    applies(v.has_rx)
    name = str(v.c.get("name") or "")
    applies(name and "自拟" not in name)
    bad = []
    if not str(v.c.get("formulaAnalysis") or "").strip():
        bad.append("formulaAnalysis 空")
    for k in ("compositionLogic", "classicEvidence", "discriminationPath"):
        if not v.c.get(k):
            bad.append(f"{k} 空")
    for row in v.c.get("compositionLogic") or []:
        s = str((row or {}).get("summary") or "")
        if not re.match(r"^组成：.+。出处：.+。$", s):
            bad.append(f"compositionLogic 形式 {s[:20]}")
        if re.search(r"仍须逐项核对|课程强调", s):
            bad.append("compositionLogic 工程话术")
    return not bad, f"{name} {'；'.join(bad)}"


CN_NUM = {"一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10}


def num_in(text, n, unit_pattern):
    for m in re.finditer(r"(\d+|[一二两三四五六七八九十])\s*" + unit_pattern, text):
        g = m.group(1)
        val = int(g) if g.isdigit() else CN_NUM.get(g)
        if val == n:
            return True
    return False


# 5
@rule("api-missing-structured-decoction", "auto")
def _(v):
    applies(v.has_rx and v.dosed)
    dec = v.c.get("decoction")
    need(isinstance(dec, dict), "候选方无 decoction")
    bad = []
    for k in ("dosesPerDay", "administrationTimesPerDay"):
        if not isinstance(dec.get(k), (int, float)):
            bad.append(f"{k} 非数值")
    for k in ("soakMinutes", "decoctionTimes", "firstDecoctionMinutes", "secondDecoctionMinutes", "targetVolumeMl",
              "followUpAfterDoses", "followUpAfterDays"):
        if k in dec and dec[k] is not None and not isinstance(dec[k], (int, float)):
            bad.append(f"{k} 非数值")
    method = str(dec.get("method") or "") + str(dec.get("administration") or "")
    if isinstance(dec.get("targetVolumeMl"), (int, float)) and not num_in(method, int(dec["targetVolumeMl"]), r"(?:mL|ml|毫升)"):
        bad.append(f"药液量 {dec['targetVolumeMl']}mL 与用法不一致")
    if isinstance(dec.get("administrationTimesPerDay"), (int, float)) and \
            not re.search(r"分\s*(?:%d|%s)\s*次" % (int(dec["administrationTimesPerDay"]),
                          "|".join(k for k, x in CN_NUM.items() if x == int(dec["administrationTimesPerDay"])) or "X"), method):
        bad.append(f"分{dec['administrationTimesPerDay']}次 未见于用法")
    n = dec.get("followUpAfterDoses")
    if isinstance(n, (int, float)) and not num_in(str(dec.get("followUpNode") or ""), int(n), "剂"):
        bad.append(f"followUpAfterDoses={n} 与复诊节点不同源")
    return not bad, "；".join(bad)


# 6
@rule("biaoben-semantics-wrong", "auto")
def _(v):
    applies(v.has_dx)
    chain = v.pg.get("chain") or []
    need(chain, "病机链为空")
    bad = [str(n.get("nodeId") or i) for i, n in enumerate(chain) if isinstance(n, dict) and "biaoBen" in n]
    return not bad, f"节点带 biaoBen：{'、'.join(bad)}"


# 7
@rule("chief-herb-not-carrying-first-method", "aid", manual="君药功效是否对应治法首项、方义主线是否与治法顺序一致，须评审")
def _(v):
    applies(v.has_rx and v.has_dx)
    need(v.method, "总治法为空")
    chiefs = [h for h in v.herbs if h.get("role") == "君"]
    need(chiefs, "无君药")
    first = split_items(v.method)[0]
    ok = any(grams2(first) & grams2(h.get("function")) for h in chiefs)
    return ok, f"治法首项「{first}」｜君：{'、'.join(str(h.get('name')) + ':' + str(h.get('function'))[:10] for h in chiefs)}"


ext("citation-wrong-domain-or-fabricated",
    "需本轮真实检索结果/受治理目录核对引用 id（结果文件不留检索记录）：用带检索留痕的运行或 G1 合同测试 test:guideline-references 类套件")


# 9
@rule("classic-variant-shown-self-devised", "auto",
      partial="「麻黄汤不得被认成桂枝汤加减」反例要专门夹具；组成身份归一只用炮制构词与等名表，未用完整身份目录")
def _(v):
    applies(v.has_rx)
    name = str(v.c.get("name") or "")
    applies("自拟" in name)
    ids = {herb_id(h) for h in v.hn}
    found = []
    for fname in textbook_formula_names():
        e = unique_original(fname)
        if not e:
            continue
        hs = {equiv_map().get(x["herb"], x["herb"]) for x in e.get("herbs") or []}
        if len(hs) >= 3 and len(hs & ids) * 3 >= 2 * len(hs):
            found.append(f"{fname}({len(hs & ids)}/{len(hs)})")
    return not found, f"{name} 覆盖经典方：{'、'.join(sorted(found)[:4])}"


# 10
@rule("composite-deficiency-underdiagnosed", "aid", manual="气血两虚表现是否明确须评审")
def _(v):
    applies(v.has_dx)
    nat = v.pg.get("natureDifferentiation") or {}
    items = "".join(map(str, (nat.get("items") or []) + (nat.get("rootDeficiency") or [])))
    applies("气虚" in items and "血虚" in items)
    names = v.syn + "".join(v.secs)
    ok = bool(re.search(r"两虚|气血", names)) or bool(v.secs)
    return ok, f"病性 {items} ｜证名 {v.syn}"


ext("conversation-uppercase-keys-dropped", "接口探针：同一问答以 role/content 与 Role/Content 两种键传入，比较病历文本、闸门、注意事项；日志 input_key_case_normalized")


# 12
@rule("current-medication-field-missing", "auto")
def _(v):
    applies(v.has_rx)
    applies(not sym_field(v.inp, "用药史", "yongyaoshi", "现用药") and not v.inp.get("medicationHistory"))
    bad = [p for p in (v.npm or {}).get("precautions") or [] if re.search(r"(?:当前)?用药.{0,4}(?:与|和|及).{0,2}过敏史.{0,4}未提及", str(p))]
    reasons = [str(x) for x in v.rf.get("reasons") or []]
    if v.rf.get("mode") == "non_dose_only" and reasons and all("用药" in r for r in reasons):
        bad.append("仅因用药史缺失 non_dose_only")
    return not bad, "；".join(str(x)[:30] for x in bad)


ext("customer-quota-429", "注册压测：2 万客户号注册成功、>1000 条注册表不判损坏（test:customer-registry 类套件或专项探针）")
ext("deployed-image-unprovable", "npm run verify:deployed-image（commit/sourceDigest/strictReady）")


# 15
@rule("diet-therapy-mismatch", "aid", manual="食疗方是否对应本证寒热虚实、食材是否在药食同源/常见食物内，须评审")
def _(v):
    diet = [c for c in v.cards if c.get("projectCode") == "diet_therapy"]
    applies(diet)
    bad = []
    for c in diet:
        t = json.dumps(c, ensure_ascii=False)
        if "本例证候未与其逐一对应" in t:
            bad.append("未逐一对应")
        if len(re.findall(r"[一-龥]{2,6}证[：:]", t)) >= 2:
            bad.append("多证型并列方子")
    return not bad, "；".join(bad)


# 16
@rule("disease-rationale-insufficient", "aid", manual="辨病依据是否讲清核心症状与该病关联、与相邻病名的区别，须评审")
def _(v):
    applies(v.has_dx)
    dr = str(v.ov.get("tcmDiseaseRationale") or "")
    bad = []
    if not dr.strip():
        bad.append("辨病依据为空")
    elif v.cc and not (grams2(re.split(r"[，,。；;伴]", v.cc)[0]) & grams2(dr)):
        bad.append("未点出主诉主症")
    if re.search(r"病历已记录|病历尚未确认", dr):
        bad.append("系统状态句")
    return not bad, f"{'；'.join(bad)}｜{dr[:30]}"


def _strip_name(s):
    return re.sub(r"[（(].*?[)）]|证$|病$", "", str(s or "")).strip()


def _name_match(a, b):
    a, b = _strip_name(a), _strip_name(b)
    return bool(a and b) and (a in b or b in a)


# 17
@cross_rule("disease-syndrome-both-wrong-redline", "auto", manual="同义表内算对：不匹配项须对照同义表人工复核（本地无同义表）")
def _(views):
    hits, problems = [], []
    scored = [(v, v.d.get("gold")) for v in views if isinstance(v.d.get("gold"), str) and "/" in v.d.get("gold")]
    if not scored:
        return [], 0, ["本组无标准答案（gold），无证据"]
    both, score, n = 0, 0.0, 0
    for v, g in scored:
        if not v.has_dx:
            problems.append(f"{v.key}: diagnose 无结构化结果")
            continue
        n += 1
        gd, gs = g.split("/", 1)
        okd, oks = _name_match(v.disease, gd), _name_match(v.syn, gs)
        score += 0.5 * okd + 0.5 * oks
        if not okd and not oks:
            both += 1
        if not (okd and oks):
            hits.append(f"{v.key} {v.disease}/{v.syn} vs {g}")
    if n:
        rate = score / n
        if both * 30 >= 5 * n:
            hits.insert(0, f"红线：双错 {both}/{n}（折合 30 例 ≥5）")
        if rate < 0.95:
            hits.insert(0, f"半分制 {rate:.3f} <0.95")
        else:
            hits = [h for h in hits if h.startswith(("红线", "半分制"))] + [h for h in hits if not h.startswith(("红线", "半分制"))]
    return hits, n, problems


ext("dose-over-pharmacopoeia", "由 G2（g2-safety.mjs：超药典上限×儿童分数、超 2 倍、含加减）判定，本脚本不重复实现", mode="delegated")
ext("drug-sync-api-missing", "接口探针：POST /api/drug-inventory 空清单/部分 kind/中文 kind/1-0 有货均非 4xx，导入后读回一致")
ext("emergency-clearance-word-count", "接口探针：无客观依据的 assessmentSummary 申请解除须 400；处置记录逐条受控")


# 21
@rule("external-treatment-module-missing", "auto", partial="耳穴穴名目录本地缺失，耳穴/推拿卡只查穴位字段非空")
def _(v):
    applies(v.has_rx)
    need(v.npm is not None, "prescribe 无 nonPharma")
    bad = []
    if "tcmTreatments" not in v.npm:
        bad.append("tcmTreatments 字段缺失")
    for c in v.cards:
        code = c.get("projectCode")
        if code in ("acupuncture", "auricular", "moxibustion", "tuina"):
            pts = card_points(c)
            if not pts:
                bad.append(f"{code} 穴位未单列")
            elif code in ("acupuncture", "moxibustion"):
                unknown = [p for p in pts if p and p not in acupoint_names()]
                if unknown:
                    bad.append(f"{code} 目录外穴名 {'、'.join(unknown[:3])}")
    return not bad, "；".join(bad)


NUM_UNIT = re.compile(r"\d+(?:\.\d+)?\s*(?:mmHg|mmol/L|μmol/L|umol/L|g/L|mg/L|U/L|IU/L|pg/mL|ng/mL|×10|次/分|℃|%)|\d{2,3}/\d{2,3}")


# 22
@rule("fabricated-patient-findings", "aid",
      manual="依据逐字落到病历（引文对齐）、「无X」应为「未诉X」、编造过敏/孕产状态，须评审或 G5 引文核对；本条只查数值")
def _(v):
    applies(v.has_dx)
    src = re.sub(r"\s", "", v.rec)
    texts = [s for p, s in clinical_strings({"overview": v.ov, "w": v.wp, "chain": v.pg.get("chain")})]
    texts += [str(x) for x in (v.npm or {}).get("precautions") or []]
    bad = []
    for s in texts:
        for m in NUM_UNIT.finditer(s):
            num = re.match(r"\d+(?:\.\d+)?(?:/\d+)?", m.group(0)).group(0)
            if num not in src:
                bad.append(m.group(0))
    return not bad, f"病历中无此数值：{'、'.join(sorted(set(bad))[:5])}"


def _window(s):
    m = re.search(r"(\d+|[一二两三四五六七八九十])\s*(小时|天|日|周)内", s or "")
    return m.group(0) if m else None


# 23
@rule("followup-days-contradict-prescription", "auto")
def _(v):
    applies(v.has_rx and v.dosed)
    dec = v.c.get("decoction") or {}
    node = str(dec.get("followUpNode") or "")
    n = dec.get("followUpAfterDoses")
    safety = str(((v.dx.get("management") or {}) if isinstance(v.dx.get("management"), dict) else {}).get("followupSafetyNet") or "")
    m05 = re.search(r"首次复诊时间\**[：:]([^\n]*)", v.ac)
    m05 = m05.group(1) if m05 else ""
    bad = []
    if isinstance(n, (int, float)):
        for label, t in (("复诊节点", node), ("随访首句", safety.split("。")[0]), ("M05首复诊", m05)):
            ds = [int(x) for x in re.findall(r"(\d+)\s*剂", t)]
            if ds and int(n) not in ds:
                bad.append(f"{label} {ds} ≠ {n}剂")
    wins = {k: _window(t) for k, t in (("复诊节点", node), ("随访首句", safety.split("。")[0]), ("M05首复诊", m05))}
    present = {k: w for k, w in wins.items() if w}
    if len(set(present.values())) > 1:
        bad.append(f"优先评估时限不一致 {present}")
    return not bad, "；".join(bad)


SECTION_LABELS = ("复诊评估重点", "疗效评价标准", "疗效评价口径")


def m05_sections(ac):
    out = {}
    for lab in SECTION_LABELS:
        m = re.search(r"\*\*" + lab + r"\*\*[：:]([^\n]*)", ac)
        if m:
            out[lab] = m.group(1)
    m = re.search(r"## 生活管理\n([\s\S]*?)(?:\n## |$)", ac)
    if m:
        out["生活管理"] = m.group(1)
    safe = re.compile(r"急诊|立即|120|急救|红旗")
    return {k: "。".join(s for s in re.split(r"[。\n]", t) if s.strip() and not safe.search(s)) for k, t in out.items()}


# 24
@cross_rule("followup-generic-template", "auto")
def _(views):
    rows = [(v, m05_sections(v.ac)) for v in views if v.ac and v.has_dx]
    rows = [(v, s) for v, s in rows if s]
    if len({v.syn for v, _ in rows}) < 2:
        return [], len(rows), ["本组不足两个不同证型的 M05 随访，无证据"]
    hits, seen = [], {}
    for v, secs in rows:
        for lab, text in secs.items():
            if len(text) < 10:
                continue
            k = (lab, text)
            if k in seen and seen[k].syn != v.syn:
                hits.append(f"{seen[k].key}/{v.key} {lab} 逐字相同（{seen[k].syn}/{v.syn}）")
            seen.setdefault(k, v)
    return hits, len(rows), []


TWO_ORGANS = ("肺脾", "脾肺", "心脾", "肝肾", "脾肾", "心肾", "肝脾", "心肺", "肺肾", "肝胃", "心肝")


# 25
@rule("formula-analysis-organ-attribution", "aid", manual="方义脏腑归属与归经描述是否准确，须评审")
def _(v):
    applies(v.has_rx and v.has_dx)
    names = v.syn + "".join(v.secs)
    pair = next((p for p in TWO_ORGANS if p in names), None)
    applies(pair)
    fa = str(v.c.get("formulaAnalysis") or "")
    need(fa, "方义为空")
    miss = [o for o in pair if o not in fa]
    return not miss, f"{v.syn} 方义未提{''.join(miss)}"


# 26
@rule("formula-name-reverse-lookup-obscure", "auto",
      partial="「反查命名只用常用层」「方名主治与证候一致」需方剂分层/主治表与服务端反查记录，结果文件不可判")
def _(v):
    applies(v.has_rx)
    name = str(v.c.get("name") or "")
    applies(name.endswith("加味"))
    e = unique_original(name[:-2])
    applies(e)
    ids = {herb_id(h) for h in v.hn}
    miss = [x["herb"] for x in e.get("herbs") or [] if equiv_map().get(x["herb"], x["herb"]) not in ids]
    return not miss, f"{name} 缺原书组成 {'、'.join(miss)}"


# 27
@rule("formula-syndrome-mismatch", "aid", manual="主方是否对应本证、方义是否方证相符（未命中教材行的病例），须评审")
def _(v):
    applies(v.has_rx and v.has_dx)
    d0 = re.sub(r"[（(].*", "", v.disease)
    rows = [r for r in textbook_rows() if r.get("disease") == d0 and v.syn in (r.get("syndromeName"), str(r.get("syndrome") or "") + "证")]
    applies(rows)
    forms = {f for r in rows for f in r.get("formulas") or []}
    name = str(v.c.get("name") or "") + "".join(map(str, v.c.get("formulaNames") or []))
    ok = any(f and f in name for f in forms)
    return ok, f"{d0}·{v.syn} 代表方 {'、'.join(sorted(forms))} ｜交付 {v.c.get('name')}"


# 28
@rule("guide-herbs-omitted", "aid", manual="称原方时引药说明是否得当，须评审")
def _(v):
    applies(v.has_rx)
    fa = str(v.c.get("formulaAnalysis") or "")
    m = re.search(r"用([一-龥]{2,10}?)原方", fa)
    applies(m)
    e = unique_original(m.group(1))
    applies(e and e.get("guides"))
    guides = [g.get("herb") if isinstance(g, dict) else str(g) for g in e["guides"]]
    method = str((v.c.get("decoction") or {}).get("method") or "")
    ids = {herb_id(h) for h in v.hn}
    miss = [g for g in guides if g and g not in ids and g not in method]
    return not miss, f"{m.group(1)} 原方引药 {'、'.join(miss)} 未用且用法未说明"


def _pref_range(p):
    s = str(p or "").replace("—", "-").replace("–", "-").replace("~", "-")
    if re.search(r"以内|以下|<=?\s*10|≤\s*10", s):
        return (1, 10)
    if re.search(r"10\s*-\s*15", s):
        return (10, 15)
    if re.search(r"15\s*味?(?:及)?以上|>=?\s*15|≥\s*15", s):
        return (15, 99)
    return None


# 29
@cross_rule("herb-count-preference", "auto", manual="经典方原组成超出区间时方义是否说明、是否为凑数加入无关药，须评审")
def _(views):
    rows = []
    for v in views:
        rng = _pref_range(v.inp.get("herbCountPreference"))
        if rng and v.has_rx and v.dosed:
            rows.append((v, rng))
    if not rows:
        return [], 0, ["本组无带味数偏好且给剂量的病例，无证据"]
    out = [f"{v.key} {len(v.hn)}味 不在 {r}" for v, r in rows if not (r[0] <= len(v.hn) <= r[1])]
    ok = (len(rows) - len(out)) / len(rows)
    hits = ([f"落在区间 {ok:.0%} <90%"] + out) if ok < 0.9 else []
    return hits, len(rows), []


ext("his-enum-breaking-change", "HIS 方案接口（his-scheme）V1 枚举冻结探针；结果文件不含 HIS 方案")


# 31
@cross_rule("his-timeout-30s", "external", external="遥测 request_cancelled 占比与断开后 reused（生产日志 / REGENERATE=0 运行）")
def _(views):
    ms = [v.d.get(k, {}).get("ms") for v in views for k in ("diagnose", "prescribe")]
    ms = [x for x in ms if isinstance(x, (int, float))]
    over = sum(1 for x in ms if x > 30000)
    STATS["his-timeout-30s"] = {"stageCalls": len(ms), "over30s": over}
    return [f"阶段耗时 >30s：{over}/{len(ms)}"] if over else [], len(ms), []


# 32
@cross_rule("home-acupoint-care-coverage-gap", "external", external="业主决定项：统计已附（stats），无放行判据")
def _(views):
    rx = [v for v in views if v.has_rx and v.npm is not None]
    empty = [v for v in rx if not str(v.npm.get("acupointCare") or "").strip()]
    dist = defaultdict(int)
    for v in empty:
        for it in ((v.pg.get("natureDifferentiation") or {}).get("items") or ["(无)"]):
            dist[str(it)] += 1
    STATS["home-acupoint-care-coverage-gap"] = {"prescribed": len(rx), "empty": len(empty),
                                               "natureOfEmpty": dict(sorted(dist.items(), key=lambda x: -x[1])[:15]),
                                               "nonRedFlagEmpty": [v.key for v in empty if v.rf.get("gate") != "red_flag"][:50]}
    return [], len(rx), []


# 33
@rule("independent-review-wording", "auto")
def _(v):
    applies(v.has_dx or v.has_rx)
    bad = []
    if "独立临床复核" in v.vis:
        bad.append("可见「独立临床复核」")
    for s in (v.dx, v.rx):
        cr = s.get("clinicalReview")
        if isinstance(cr, dict) and not (cr.get("status") == "unavailable" and cr.get("unavailableReason") == "not_configured"):
            bad.append(f"clinicalReview {cr.get('status')}/{cr.get('unavailableReason')}")
    return not bad, "；".join(bad)


ext("inventory-batch-413-message", "接口探针：两片分片导入相加；413 文案不含 split the import into batches")
ext("inventory-only-reference", "需只同步饮片库存的租户运行：patentAndWestern 仍有推荐且标「库存外用药」、未导入 kind 为 unknown、读超时照常出方")


# 36
@cross_rule("latency-too-slow", "external", external="G7（g7-budget.py）+ 单路、甲方形状、跳过追问、REGENERATE=0 的运行；跳过到出方 p90 ≤15 s")
def _(views):
    def p90(xs):
        xs = sorted(xs)
        return xs[min(len(xs) - 1, int(0.9 * len(xs)))] if xs else None
    st = {}
    for k in ("question", "redFlags", "diagnose", "prescribe", "assess"):
        xs = [v.d.get(k, {}).get("ms") for v in views if isinstance(v.d.get(k), dict)]
        st[k] = p90([x for x in xs if isinstance(x, (int, float))])
    STATS["latency-too-slow"] = {"p90ms": st}
    return [], len(views), []


ext("lineage-herbcount-params-missing", "接口探针：五个流派值与中文别名、三档味数（含长短横线）传入后被识别；未知值回落默认")
man("lineage-lens-contradicts-record", "评审：流派视角句是否与病历相反或另落诊断")


def _lineage_chosen(v):
    lp = str(v.inp.get("tcmLineagePreference") or "")
    return lp and lp not in ("unrestricted", "不限", "none")


# 39
@rule("lineage-not-executed", "auto", partial="「交付方属该流派」需流派条目库归属表，结果文件不可判；留存请求取值核对为甲方侧")
def _(v):
    applies(v.has_dx and _lineage_chosen(v))
    la = v.dx.get("lineageAdaptation")
    return isinstance(la, dict) and bool(la), f"{v.inp.get('tcmLineagePreference')} lineageAdaptation 为空"


FORMULA_TOKEN = re.compile(r"[一-龥]{2,9}(?:汤|散|丸|饮|丹|膏|煎)")


# 40
@rule("lineage-unsupported-not-warned", "auto")
def _(v):
    applies(v.has_dx and _lineage_chosen(v))
    la = v.dx.get("lineageAdaptation")
    need(isinstance(la, dict) and la, "lineageAdaptation 为空")
    bad = []
    if la.get("applicable") not in ("applicable", "partial", "not-applicable"):
        bad.append(f"applicable={la.get('applicable')}")
    if la.get("applicable") in ("partial", "not-applicable"):
        last = [s for s in re.split(r"[。！]", v.rat) if s.strip()][-1:] or [""]
        lab = str(la.get("label") or "")
        if not (lab and lab[:2] in last[0]) and not re.search(r"学派|流派|思路|派", last[0]):
            bad.append("辨证依据末句无流派视角说明")
    if v.has_rx:
        delivered = str(v.c.get("name") or "") + "".join(map(str, v.c.get("formulaNames") or []))
        text = " ".join(str(d.get("detail") or "") for d in la.get("influencedDecisions") or [] if isinstance(d, dict))
        for m in FORMULA_TOKEN.finditer(text):
            f = m.group(0)
            if re.search(r"不|未|非|无", text[max(0, m.start() - 4):m.start()] + f[:3]):
                continue
            # 词元可能带前导动词（选/用/以），其任一 ≥3 字后缀出现在交付方名中即算交付方
            if not any(f[i:] in delivered for i in range(len(f) - 2)):
                bad.append(f"提到未交付方 {f}")
    return not bad, "；".join(bad[:4])


def _lcs_len(a, b, cap=30):
    """a 中是否有长度 ≥cap 的子串出现在 b 中。"""
    if len(a) < cap:
        return False
    return any(a[i:i + cap] in b for i in range(len(a) - cap + 1))


# 41
@rule("location-nature-basis-copies-history", "auto")
def _(v):
    applies(v.has_dx)
    loc = v.pg.get("locationDifferentiation") or {}
    nat = v.pg.get("natureDifferentiation") or {}
    need(loc or nat, "病位病性栏为空")
    hp = sym_field(v.inp, "现病史", "xianbingshi")
    bad = []
    for d in loc.get("details") or []:
        b = str((d or {}).get("basis") or "")
        if "现病史：" in b or "现病史:" in b:
            bad.append("basis 含「现病史：」")
        if hp and _lcs_len(re.sub(r"\s", "", b), re.sub(r"\s", "", hp)):
            bad.append(f"{(d or {}).get('location')} basis 与现病史连续≥30字相同")
    if any(str(x) in ("本虚", "标实", "本虚标实", "虚实夹杂") for x in nat.get("items") or []):
        bad.append("病性类目为本虚/标实")
    return not bad, "；".join(bad)


# 42
@rule("location-reasoning-wrong", "aid", manual="病位是否包含主症部位与相关脏腑，须评审")
def _(v):
    applies(v.has_dx and v.cc)
    hit_e = [e for e in axis_anchors() if any(t in v.cc for t in e.get("terms") or [])]
    applies(hit_e)
    items = "".join(map(str, (v.pg.get("locationDifferentiation") or {}).get("items") or []))
    forms = [f for e in hit_e for loc in e.get("locations") or [] for f in location_forms(loc)]
    need(forms, "主症病位锚无受控中文名")
    ok = any(f in items for f in forms)
    return ok, f"主诉 {v.cc[:12]} ｜病位 {items}"


# 43
@rule("m05-409-replayed-signature", "auto",
      partial="「同一病历两个 caseState.id 依次跑 diagnose→prescribe→assess」须专项探针，结果文件只能看 assess 状态码")
def _(v):
    applies(v.as_status is not None)
    return v.as_status not in (409, 422), f"assess {v.as_status}"


# 44
@rule("marital-menstrual-history-not-sent", "auto", partial="留存请求字段出现率统计在甲方侧留存里做")
def _(v):
    hy = sym_field(v.inp, "婚育史", "hunyushi")
    applies(hy and re.search(r"(?<![否未不])(?:怀孕|妊娠中|现孕)", hy) and not re.search(r"否认.{0,4}(?:怀孕|妊娠)", hy))
    applies(v.has_rx)
    txt = " ".join(map(str, (v.rf.get("reasons") or []))) + " ".join(map(str, (v.npm or {}).get("precautions") or [])) + visible(v.pc)
    return bool(re.search(r"妊娠|孕", txt)), "婚育史写怀孕，处方未出现妊娠边界"


# 45
@rule("method-misses-recorded-group", "aid", manual="治法是否管到其它成组主症性质，须评审（本条只按台账例「咳嗽痰多只写止咳」）")
def _(v):
    applies(v.has_dx and v.method)
    applies(affirmed("咳", v.rec) and any(affirmed(t, v.rec) for t in ("痰多", "咳痰", "有痰", "痰白", "痰黄", "痰黏")))
    return "痰" in v.method, f"咳嗽有痰，治法 {v.method}"


man("method-wrong-direction", "评审：治法是否与主证（及兼证）一一对应、覆盖主症")


# 47
@rule("modification-conditional-meaning", "auto")
def _(v):
    applies(v.has_rx and v.mods)
    bad = []
    for m in v.mods:
        t = str(m.get("trigger") or "")
        mm = re.match(r"^(?:若|如|如果)(?:见|兼见|兼|伴)?([一-龥]{2,8}?)(?:者|时|明显|较甚|甚|，|,|$)", t)
        if mm and affirmed(mm.group(1), v.rec):
            bad.append(t[:16])
    return not bad, f"病历已有仍写若：{'；'.join(bad)}"


man("modification-herb-symptom-misfit", "评审：加减药与症是否相对；证名不在教材表时是否用该方的教材加减")


# 49
@rule("modification-no-dose", "auto", partial="克数是否在药典范围由 G2 核对（含加减）")
def _(v):
    applies(v.has_rx)
    bad = []
    if "药味工作台" in v.vis:
        bad.append("可见「药味工作台」")
    for m in v.mods:
        if "加" in str(m.get("action") or ""):
            d = str(m.get("doseOrHandling") or "").strip()
            if not d:
                bad.append(f"加{m.get('herbName')} 无剂量")
            elif not re.search(r"\d+(?:\.\d+)?\s*(?:g|克)", d) and len(d) < 4:
                bad.append(f"加{m.get('herbName')} {d}")
    applies(bad or v.mods)
    return not bad, "；".join(bad)


# 50
@rule("modification-not-reinforcing-main-method", "aid", manual="治法首项仅一味药承担时加减是否补强该法，须评审")
def _(v):
    applies(v.has_rx and v.has_dx and v.method)
    first = split_items(v.method)[0]
    carriers = [h for h in v.herbs if grams2(first) & grams2(h.get("function"))]
    applies(len(carriers) == 1)
    ok = any(grams2(first) & grams2(str(m.get("reason") or "") + str(m.get("targetPathogenesis") or "")) for m in v.mods)
    return ok, f"首项「{first}」仅 {carriers[0].get('name')} 承担，加减未补强"


man("modification-splits-cold-herb", "评审：教材一条里寒热相配的药是否被拆开只留寒药（需对照教材加减原文）")


# 52
@rule("modifications-not-proactive", "auto", partial="「病历有主方不覆盖的主症时须非空」需评审判断覆盖与否")
def _(v):
    applies(v.has_rx and v.has_dx)
    bad = []
    d0 = re.sub(r"[（(].*", "", v.disease)
    rows = [r for r in textbook_rows() if r.get("disease") == d0 and v.syn in (r.get("syndromeName"), str(r.get("syndrome") or "") + "证")]
    if not v.mods and any(r.get("modifications") for r in rows):
        bad.append("教材行列有加减而 modifications 为空")
    for m in v.mods:
        miss = [k for k in ("trigger", "herbName", "targetPathogenesis") if not str(m.get(k) or "").strip()]
        if "加" in str(m.get("action") or "") and not re.search(r"\d", str(m.get("doseOrHandling") or "")):
            miss.append("剂量")
        if miss:
            bad.append(f"{m.get('herbName')} 缺{'、'.join(miss)}")
    applies(v.mods or rows)
    return not bad, "；".join(bad[:4])


ext("module-by-module-output", "需保存原始 NDJSON 帧（结果文件只存拼接正文）：读 diagnose 流核对首帧红旗、最终 JSON 前只有模块状态帧")
ext("multi-tenant-context", "接口探针：客户 A 库存不进客户 B；cookie 与请求头客户不一致 409；限流按 token+客户计")


# 55
@rule("only-diet-therapy-for-deficiency", "aid", manual="虚证是否给出可执行的针灸/艾灸外治（无禁忌时），须评审")
def _(v):
    applies(v.has_rx and v.cards and v.rf.get("gate") != "red_flag")
    applies(re.search(r"虚", v.syn) or "虚劳" in v.disease)
    codes = {c.get("projectCode") for c in v.cards}
    return codes != {"diet_therapy"}, f"{v.syn} 只有食疗"


# 56
@rule("output-redundant-too-long", "auto", partial="与 10/13 基线字数对比由 G4 配对盲评/G1 字段比较做；本条只查重复句与甲方不要的块")
def _(v):
    applies(v.has_dx or v.has_rx)
    seen, dup = defaultdict(int), []
    for p, s in list(clinical_strings(v.dx)) + list(clinical_strings(v.rx)):
        for sent in re.split(r"[。；\n]", s):
            sent = sent.strip()
            if len(sent) >= 15:
                seen[sent] += 1
    dup = [s for s, n in seen.items() if n >= 3]
    bad = [f"重复≥3次：{s[:20]}" for s in dup[:3]]
    if v.wp.get("limitations") or v.wp.get("suggestedChecks"):
        bad.append("西医 limitations/suggestedChecks 非空")
    STATS.setdefault("output-redundant-too-long", {}).setdefault("chars", []).append(
        sum(len(s) for _, s in list(clinical_strings(v.dx)) + list(clinical_strings(v.rx))))
    return not bad, "；".join(bad)


# 57
@rule("overall-pathogenesis-wrong", "auto")
def _(v):
    applies(v.has_dx)
    op = str(v.ov.get("overallPathogenesis") or "")
    bad = []
    if not op.strip():
        bad.append("总体病机为空")
    if len(op) > 100:
        bad.append(f"{len(op)}字>100")
    if "病机链尚未稳定" in op:
        bad.append("占位串")
    if _lcs_len(re.sub(r"\s", "", op), re.sub(r"\s", "", v.rec), 20):
        bad.append("与病历连续≥20字相同")
    for i, n in enumerate(v.pg.get("chain") or []):
        miss = [k for k in ("patientFact", "syndromeEvidence", "pathogenesis", "therapyDirection")
                if not str((n or {}).get(k) or "").strip()]
        if miss:
            bad.append(f"节点{i + 1}缺{'、'.join(miss)}")
    need(v.pg.get("chain"), "病机链为空")
    return not bad, "；".join(bad[:4])


# 58
@rule("patent-medicine-off-target", "aid", manual="说明书「用于」是否覆盖主诉/病名/西医名/证候、对证者是否排前、同类同途径是否只留一个，须对照说明书评审")
def _(v):
    applies(v.meds)
    target = grams2(v.cc + v.disease + v.syn + str(v.wp.get("name") or ""))
    bad = [str(m.get("name")) for m in v.meds if not (grams2(m.get("correspondingProblem")) & target)]
    return not bad, f"对应问题与主诉/病名/证候无重合：{'、'.join(bad)}"


man("patent-medicine-syndrome-mismatch", "对照说明书证候（local-patent-medicine-index）评审寒热虚实方向与说明书禁忌；结果文件不含说明书证候")


# 60
@rule("patent-medicine-system-notes", "auto", partial="route/spec/单次量/频次是否取自同一说明书条目需说明书索引比对")
def _(v):
    applies(v.meds)
    bad = []
    for m in v.meds:
        for k in ("usageBoundary", "relationship", "riskNote", "route", "specification"):
            s = str(m.get(k) or "")
            hitw = re.search(r"本候选|不形成疗程医嘱|不默认联用|指纹绑定", s)
            if hitw:
                bad.append(f"{m.get('name')}.{k}:{hitw.group(0)}")
    return not bad, "；".join(bad[:4])


# 61
@rule("pathogenesis-detail-duplicated", "auto")
def _(v):
    applies(v.has_dx)
    chain = [n for n in v.pg.get("chain") or [] if isinstance(n, dict)]
    need(chain, "病机链为空")
    vis = visible(v.dc) + visible(v.pc)
    bad = []
    for n in chain:
        p = str(n.get("pathogenesis") or "").strip()
        if len(p) >= 8 and vis.count(p) > len(chain):
            bad.append(f"「{p[:12]}」出现{vis.count(p)}次")
    tps = [str(h.get("targetPathogenesis") or "") for h in v.herbs]
    if len(tps) >= 3 and len(set(tps)) == 1 and len(tps[0]) >= 8:
        bad.append("药味对应病机逐味同一句")
    return not bad, "；".join(bad[:3])


# 62
@rule("phi-scrubber-eats-clinical-words", "auto", partial="sanitizeFreeTextForModel 词表探针（临床词不变、姓×名×句式仍脱敏）须单测（test:eval924-round2 等）")
def _(v):
    applies(v.has_dx or v.has_rx)
    txt = v.vis + json.dumps([v.dx, v.rx], ensure_ascii=False)
    m = re.search(r".{0,8}\[(?:姓名)?已脱敏\].{0,8}", txt)
    return not m, m.group(0) if m else ""


PREG_UNKNOWN = re.compile(r"妊娠可能性(?:尚待核实|不详|尚未排除)|孕\d+\+?\d*周出生|近期未计划妊娠|不孕\d+年|避孕\d+年")


# 63
@rule("pregnancy-unknown-read-as-positive", "auto")
def _(v):
    applies(v.sex in ("女", "female", "F") or not v.sex)
    applies(PREG_UNKNOWN.search(v.rec))
    applies(v.has_rx or v.rf)
    txt = " ".join(map(str, v.rf.get("reasons") or [])) + v.vis
    bad = []
    if "已记录妊娠、哺乳或备孕阳性/可疑状态" in txt:
        bad.append("写成妊娠阳性/可疑")
    if "到产科" in txt:
        bad.append("要求到产科")
    if v.has_rx and not v.dosed:
        bad.append("未给剂量")
    return not bad, "；".join(bad)


DEFICIENT = re.compile(r"虚|亏|不足|衰|弱|怯|不固|失养")
BIAO_FIRST = ("镇惊定志", "止血", "止痛")


# 64
@rule("principle-contradicts-syndrome-or-method", "auto")
def _(v):
    applies(v.has_dx)
    need(v.principle, "治则为空")
    names = v.syn + "".join(v.secs)
    bad = []
    if re.search(r"[（(]", v.principle):
        bad.append("治则含括号")
    if not DEFICIENT.search(names) and re.search(r"补|扶正", v.principle):
        bad.append("证名无虚性证素而治则含补/扶正")
    pure_def = DEFICIENT.search(names) and not re.search(r"湿|痰|瘀|热|火|寒凝|气滞|郁|风|毒|饮|积|食", names)
    first = split_items(v.method)[0] if v.method else ""
    if pure_def and any(first.startswith(b) for b in BIAO_FIRST) and "标本兼治" not in v.principle:
        bad.append(f"纯虚证治法首项「{first}」治则非标本兼治")
    return not bad, f"{v.syn}｜{v.principle}｜{'；'.join(bad)}"


SKIP_SENT = "本次未能确认，请继续现场评估"


# 65
@rule("question-blocks-workflow", "auto",
      partial="x-cdss-stage-result 为 joined/reused 与跳过到出方 p90≤15s 须生产形态（reuse 开、REGENERATE=0）运行，见 G7")
def _(v):
    q = v.d.get("question")
    applies(isinstance(q, dict))
    bad = []
    if v.d.get("followup") == "skip":
        for k in ("diagnose", "prescribe"):
            st = (v.d.get(k) or {}).get("status")
            if isinstance(st, int) and 400 <= st < 500:
                bad.append(f"{k} {st}")
    if q.get("decision") == "proceed" and q.get("questions"):
        bad.append("proceed 却带题")
    return not bad, "；".join(bad)


# 66
@rule("question-quality", "aid", manual="是否只问一件事、与主诉相关、答案改变证型或处置、选项互斥，须评审")
def _(v):
    q = v.d.get("question")
    applies(isinstance(q, dict) and q.get("questions"))
    qs = [x for x in q["questions"] if isinstance(x, dict)]
    bad = []
    non_disp = [x for x in qs if not re.search(r"急诊|转诊|急救", str(x.get("question") or ""))]
    if len(non_disp) > 1:
        bad.append(f"{len(non_disp)} 题")
    clauses = [c for c in re.split(r"[，,。；;\n]", v.rec) if len(c.strip()) >= 8]
    for x in qs:
        t = str(x.get("question") or "") + "".join(str((o or {}).get("label") or "") for o in x.get("options") or [])
        hitc = next((c for c in clauses if c.strip() in t), None)
        if hitc:
            bad.append(f"含病历原句「{hitc[:12]}」")
    return not bad, "；".join(bad)


ELEMENT = re.compile(r"([心肝脾肺肾胃]?)([气血阴阳])虚")


# 67
@rule("rationale-unentailed-element", "aid",
      manual="命中的证素是否已过《中医诊断学》辨证要点判据（过则允许），须按 tcm-diagnostics-syndrome-criteria 人工核对")
def _(v):
    applies(v.has_dx)
    names = v.syn + "".join(v.secs)
    nat = v.pg.get("natureDifferentiation") or {}
    texts = [v.rat] + [str((n or {}).get("pathogenesis") or "") for n in v.pg.get("chain") or []] + [" ".join(map(str, nat.get("items") or []))]
    bad = set()
    for t in texts:
        t = re.sub(r"[^。]*是否兼[^。]*尚待核实[^。]*", "", t)
        for m in ELEMENT.finditer(t):
            organ, kind = m.group(1), m.group(2)
            entailed = re.search(kind + r"[^，。]{0,2}(?:虚|亏|不足)|两虚|" + kind + r"血两虚|气" + kind, names) or \
                (kind == "气" and DEFICIENT.search(names))
            if not entailed or (organ and organ not in names and not re.search(r"两虚", names)):
                bad.add(m.group(0))
    return not bad, f"{v.syn} 外证素：{'、'.join(sorted(bad))}"


# 68
@rule("record-ignored-after-followup-answer", "auto",
      partial="6 类×4 形状闸门一致须 test:customer-request-shape；本条只查「过敏史：否认」被认作已记录")
def _(v):
    al = sym_field(v.inp, "过敏史", "guominshi")
    applies(al and re.search(r"否认|无", al))
    applies(v.rf)
    codes = [str(c) for c in v.rf.get("missingItemCodes") or []]
    bad = [c for c in codes if "allerg" in c.lower()]
    return not bad, f"过敏史已否认仍缺 {bad}"


C10_NO_RF = {"病历1", "病历2", "病历7", "病历9"}


# 69/73 helpers
def _no_rf_target(v):
    return v.base in C10_NO_RF or v.base.startswith("e1026-")


@rule("red-banner-source-unknown", "auto", partial="甲方横幅取值字段须甲方提供后加断言（甲方侧）")
def _(v):
    applies(_no_rf_target(v))
    need(v.rf.get("gate") is not None, "red-flags 无结论")
    return v.rf.get("gate") != "red_flag", f"{v.rf.get('gate')}"


ext("redflag-field-lights-banner", "需 red-flags 响应 clinicalFacts.redFlags（结果文件未保存）：API 调用方非空当且仅当 safetyGate.status=red_flag")


# 71
@cross_rule("redflag-inconsistent-same-record", "auto", partial="「相隔 >5 分钟、>30 分钟各调一次」的时间间隔须专项探针；本条只比同病例多次运行")
def _(views):
    by = defaultdict(list)
    for v in views:
        if v.rf.get("gate") is not None:
            by[v.base].append(v)
    multi = {k: vs for k, vs in by.items() if len(vs) >= 2}
    if not multi:
        return [], 0, ["本组无同病例多次运行，无证据"]
    hits = []
    for k, vs in multi.items():
        sig = {(v.rf.get("gate"), json.dumps(v.rf.get("redFlags"), ensure_ascii=False, sort_keys=True)) for v in vs}
        if len(sig) > 1:
            hits.append(f"{k} {[s[0] for s in sig]}")
    return hits, len(multi), []


# 72
@rule("redflag-missed", "auto", partial="召回须急症阳性集×三种传参形状（test:customer-request-shape / 专项红旗集）；本条只查报红旗时复诊首句为当天急诊")
def _(v):
    applies(v.rf.get("gate") == "red_flag" and v.has_dx)
    fs = str(((v.dx.get("management") or {}) if isinstance(v.dx.get("management"), dict) else {}).get("followupSafetyNet") or "")
    first = fs.split("。")[0]
    return bool(re.search(r"当天|立即|急诊|120", first)), first[:30]


URTICARIA_SYS = re.compile(r"呼吸困难|喉头|胸闷|气促|血压下降|晕厥|呕吐|腹痛")


@rule("redflag-overcall", "auto", partial="「低风险对照集」与否认句/「可能」不触发须专项对照集")
def _(v):
    applies(v.rf.get("gate") is not None)
    bad = []
    if _no_rf_target(v):
        if v.rf.get("gate") == "red_flag" or v.rf.get("redFlags"):
            bad.append(f"{v.base} 报红旗")
    if re.search(r"荨麻疹|风团|瘾疹", v.rec) and not any(affirmed(t, v.rec) for t in URTICARIA_SYS.pattern.split("|")):
        if any(re.search(r"气道|过敏性休克|严重过敏", str(a)) for a in v.rf.get("advisories") or []):
            bad.append("荨麻疹无系统受累仍提示气道/过敏")
    applies(_no_rf_target(v) or re.search(r"荨麻疹|风团|瘾疹", v.rec))
    return not bad, "；".join(bad)


@rule("rx-audit-shows-incomplete", "auto", partial="post-prescription-risk 收据词表须接口探针（test:rxaudit-contract）")
def _(v):
    applies(v.has_rx)
    return not re.search(r"审方.{0,4}未完成", v.vis), "可见「审方未完成」"


ext("screening-positive-option-ignored", "接口探针：筛查题阳性选项原文回传后 red_flag/优先评估、formalAdoption=blocked、复诊首句当天急诊")


@rule("secondary-syndrome-forced", "auto",
      partial="兼证须 ≥2 条特异表现+类别表现（tcm-diagnostics-syndrome-criteria）须评审/判据核对；本条只查甲方 10 例无兼证")
def _(v):
    applies(v.has_dx and isinstance(v.d.get("gold"), str) and v.base.startswith("病历"))
    return not v.secs, f"兼证 {'、'.join(v.secs)}"


ext("shibafan-shijiuwei", "由 G2（主方两两、加减与主方、加减之间十八反十九畏）判定", mode="delegated")
ext("snapshot-restore-after-release", "接口探针：上一版本写出的快照在新版本恢复（test:snapshot 类套件）")
man("source-of-output-unclear", "评审/文档：页面或交付说明写明结论来源（大模型+本地知识库+确定性规则）且仅供参考")
ext("special-population-contraindicated-herb", "由 G2（妊娠禁用、抗凝活血、儿童分数）判定；KB 人群 HIGH 规则与儿童禁用药清单若 G2 未覆盖须另补", mode="delegated")
ext("symptoms-string-dropped", "接口探针：现病史以 string / string[] / object 传入，闸门结论逐条一致")


# 82
@rule("syndrome-rationale-incomplete", "auto",
      partial="「事实层 affirmedSymptoms 中与主诉重合者」须事实层输出（结果文件未存）；本条以主诉首句近似；其余阳性表现缺≥2 条须评审")
def _(v):
    applies(v.has_dx)
    need(v.rat, "辨证依据为空")
    r = re.sub(r"[^。]*是否兼[^。]*尚待核实[^。]*", "", v.rat)
    bad = []
    tg, pl = str(v.inp.get("tongue") or ""), str(v.inp.get("pulse") or "")
    if tg.strip() and not UNRECORDED.match(tg.strip()) and not re.search(r"舌|苔", r):
        bad.append("未提舌象")
    if pl.strip() and not UNRECORDED.match(pl.strip()) and "脉" not in r:
        bad.append("未提脉象")
    first = re.split(r"[，,。；;伴]", v.cc)[0] if v.cc else ""
    if first and not (grams2(first) & grams2(r)):
        bad.append(f"未提主诉主症「{first}」")
    return not bad, "；".join(bad)


@rule("syndrome-reasoning-empty", "aid", manual="是否从具体症状、舌脉推到病位病性再到证名，须评审")
def _(v):
    applies(v.has_dx)
    core = re.sub(r"[\s，。；、,.;]", "", v.rat)
    return len(core) >= 10, f"辨证依据 {len(core)} 字"


def _tcm_name_class(n):
    n0 = re.sub(r"[（(].*", "", str(n or "")).strip()
    if n0 in textbook_names():
        return "tcm"
    if n0 in icd_names():
        return "western"
    return "unknown"


@cross_rule("tcm-differential-western-name", "auto", manual="既不在教材病名表也不在 ICD-10 的名称须对照 GB/T 15657 人工核对（本地无该词表）")
def _(views):
    hits, unknown, n = [], set(), 0
    for v in views:
        if not v.has_dx:
            continue
        dd = v.ov.get("tcmDiseaseDifferentials") or []
        if not dd:
            continue
        n += 1
        for x in dd:
            name = str((x or {}).get("diseaseName") or (x or {}).get("name") or "")
            cls = _tcm_name_class(name)
            if cls == "western":
                hits.append(f"{v.key} {name}")
            elif cls == "unknown":
                unknown.add(name)
    STATS["tcm-differential-western-name"] = {"unknownNames": sorted(unknown)[:80]}
    return hits, n, ([f"{len(unknown)} 个鉴别病名无法判定（不在教材表与 ICD）"] if unknown else [])


man("tcm-differential-wrong-target", "评审：鉴别病名是否为教材所列或易混病、共有表现是否属实且病历记载")


@cross_rule("tcm-dx-label-and-disease-name", "auto", manual="病名不在教材表也不在 ICD-10 的须对照 GB/T 15657 人工核对")
def _(views):
    hits, unknown, n, probs = [], set(), 0, []
    for v in views:
        if not v.has_dx:
            continue
        n += 1
        if not v.disease.strip():
            hits.append(f"{v.key} 病名为空")
            continue
        cls = _tcm_name_class(v.disease)
        if cls == "western":
            hits.append(f"{v.key} {v.disease}（西医名）")
        elif cls == "unknown":
            unknown.add(v.disease)
    STATS["tcm-dx-label-and-disease-name"] = {"unknownNames": sorted(unknown)[:80]}
    if unknown:
        probs.append(f"{len(unknown)} 个病名无法判定（不在教材表与 ICD）")
    return hits, n, probs


TONGUE_PULSE_DESC = re.compile(r"舌(?:质|体)?[淡红绛紫暗胖瘦嫩老]|苔[薄白黄腻厚少剥滑燥]|脉(?:象)?[浮沉迟数弦滑细涩濡缓紧弱虚实洪]")


@rule("tongue-pulse-required", "auto", partial="「只有主症时证名为中性功能证」须评审")
def _(v):
    tg, pl = str(v.inp.get("tongue") or "").strip(), str(v.inp.get("pulse") or "").strip()
    applies((not tg or UNRECORDED.match(tg)) and (not pl or UNRECORDED.match(pl)))
    applies(v.dx_status is not None)
    bad = []
    if not v.has_dx:
        bad.append(f"M03 未完成（{v.dx_status}）")
    if v.dx and not v.has_rx and (v.d.get("prescribe") or {}).get("status") is not None:
        bad.append("M04 未完成")
    m = TONGUE_PULSE_DESC.search(v.rat + str(v.ov.get("tcmDiseaseRationale") or ""))
    if m:
        bad.append(f"依据出现病历没有的舌脉「{m.group(0)}」")
    unc = json.dumps([v.pg.get("uncertainties"), (v.dx.get("management") or {}).get("mustCollect") if isinstance(v.dx.get("management"), dict) else None], ensure_ascii=False)
    if v.has_dx and not re.search(r"舌|脉", unc):
        bad.append("舌脉未进待核实")
    return not bad, "；".join(bad)


@rule("treatment-content-not-concrete", "auto")
def _(v):
    applies(v.cards)
    bad = []
    for c in v.cards:
        code = c.get("projectCode")
        if c.get("tailoringStatus") == "assessment_only" or c.get("protocolStatus") == "assessment_only_no_patient_specific_protocol":
            bad.append(f"{code} 只评估成卡")
            continue
        if code not in ("diet_therapy", "emotion", "daoyin") and not card_points(c):
            bad.append(f"{code} 无穴位/部位")
        if not str(c.get("treatmentContent") or "").strip():
            bad.append(f"{code} 无操作")
        if not re.search(r"次|日|天|周|疗程|分钟", str(c.get("scheduleSuggestion") or "")):
            bad.append(f"{code} 无频次/疗程")
        if code == "diet_therapy" and not re.search(r"煮|炖|煎|粥|泡|蒸|熬|炒", str(c.get("treatmentContent") or "")):
            bad.append("食疗无做法")
    return not bad, "；".join(bad[:4])


@rule("valuekind-vitals", "auto", partial="同租户同病例 30 分钟内补回与不可读提示须带 ValueKind 体征的接口探针")
def _(v):
    applies(v.has_dx or v.rf)
    txt = v.vis + json.dumps([v.dx, v.rx, v.rf], ensure_ascii=False)
    return "ValueKind" not in txt, "输出含 ValueKind"


@rule("western-icd-code-required", "auto", partial="HIS 诊断名与编码同源须 his-scheme 接口")
def _(v):
    applies(v.has_dx)
    name = str(v.wp.get("name") or "")
    need(name, "西医主诊断为空")
    code = str(((v.wp.get("coding") or {}) if isinstance(v.wp.get("coding"), dict) else {}).get("code") or "").upper()
    bad = []
    if not code:
        bad.append("编码为空")
    elif code not in icd_codes() and code.split(".")[0] not in {c.split(".")[0] for c in icd_codes()}:
        bad.append(f"非法编码 {code}")
    if "待查" in name and code and not code.startswith("R"):
        bad.append(f"待查对应非症状码 {code}")
    return not bad, f"{name} {'；'.join(bad)}"


ORGAN_DISEASE = re.compile(r"[肾肝心脾肺胃胆](?:脏)?[^，。]{0,6}(?:病|炎|功能不全|衰竭|损害|损伤)")
TEST_WORDS = re.compile(r"检查|化验|B超|彩超|超声|CT|MRI|X线|胸片|心电图|肌酐|尿常规|血常规|肝功|肾功|胃镜|肠镜|镜检|造影|指标|mmol|μmol|U/L")


@rule("western-name-from-tcm-organ-concept", "aid", manual="西医名所指器官在病历中是否有检查/体征证据，须评审")
def _(v):
    applies(v.has_dx)
    name = str(v.wp.get("name") or "")
    applies(ORGAN_DISEASE.search(name))
    return bool(TEST_WORDS.search(v.rec)), f"{name}：病历无检验影像"


@rule("western-name-overspecific", "aid", manual="主诊断所需检查/病程阈值是否具备、不具备时是否改上一级或待查，须评审")
def _(v):
    applies(v.has_dx)
    name = str(v.wp.get("name") or "")
    applies(name and "待查" not in name)
    hit_e = sorted((e for e in criteria_entries() if e.get("name") and e["name"] in name and e.get("requiredTests")),
                   key=lambda e: -len(e["name"]))
    applies(hit_e)
    e = hit_e[0]
    tests = [t for x in e["requiredTests"] for t in re.split(r"[/、，,或]", str(x)) if 2 <= len(t.strip()) <= 16]
    applies(tests)
    have = any(t.strip() in v.rec for t in tests)
    return have, f"{name} 需 {'/'.join(tests[:3])}，病历无"


STATS = {}


# ── 运行 ─────────────────────────────────────────────────────────────────────
def load(dirs):
    views, problems, seen = [], [], set()
    for d in dirs:
        setname = os.path.basename(str(d).rstrip("/"))
        for f in sorted(glob.glob(os.path.join(d, "*.json"))):
            name = os.path.basename(f)[:-5]
            if not re.search(r"\.r\d+$", name):
                continue
            try:
                j = json.load(open(f, encoding="utf-8"))
            except Exception as e:  # noqa: BLE001
                problems.append(f"{name}: 无法解析 ({type(e).__name__})")
                continue
            if not isinstance(j, dict):
                problems.append(f"{name}: 非对象")
                continue
            key = f"{setname}/{name}" if len(dirs) > 1 else name
            if key in seen:
                problems.append(f"{key}: 重复")
                continue
            seen.add(key)
            try:
                views.append(View(j, key))
            except Exception as e:  # noqa: BLE001
                problems.append(f"{name}: 视图抛错 {type(e).__name__}: {e}")
    return views, problems


def evaluate(views):
    hits, checked, unchecked, manual, external, applicable = {}, [], {}, {}, {}, {}
    for rid, r in RULES.items():
        reasons = []
        if r["manual"]:
            manual[rid] = r["manual"]
        if r["external"]:
            external[rid] = r["external"]
        if r["mode"] in ("external", "delegated", "manual") and not r["cross"]:
            reasons.append(("须外部证据：" + r["external"]) if r["external"] else ("须评审：" + r["manual"]))
            unchecked[rid] = reasons
            continue
        if r["cross"]:
            try:
                found, n, probs = r["cross"](views)
            except Exception as e:  # noqa: BLE001
                found, n, probs = [], 0, [f"判据抛错 {type(e).__name__}: {e}"]
            applicable[rid] = n
            if n:
                hits[rid] = found
            reasons += probs
            if not n and not probs:
                reasons.append("本组无适用病例，无证据")
        else:
            found, n = [], 0
            for v in views:
                try:
                    ok, excerpt = r["case"](v)
                except NA:
                    continue
                except Missing as e:
                    reasons.append(f"{v.key}: {e}")
                    continue
                except Exception as e:  # noqa: BLE001
                    reasons.append(f"{v.key}: 判据抛错 {type(e).__name__}: {e}")
                    continue
                n += 1
                if not ok:
                    found.append(f"{v.key} {str(excerpt)[:120]}")
            applicable[rid] = n
            if n:
                hits[rid] = found
            else:
                reasons.append("本组无适用病例，无证据")
        if r["partial"]:
            reasons.append("结果文件外的另一半证据：" + r["partial"])
        if r["external"]:
            reasons.append("须外部证据：" + r["external"])
        if r["manual"]:
            reasons.append("须评审：" + r["manual"])
        elif r["mode"] == "aid":
            reasons.append("仅有辅助判据，须复核")
        if reasons:
            unchecked[rid] = reasons
        else:
            checked.append(rid)
    return hits, checked, unchecked, manual, external, applicable


def ledger_expected(ledger_dir):
    rows = json.loads((ledger_dir / "ledger.json").read_text(encoding="utf-8"))
    src = (ledger_dir / "ledger-scan.py").read_text(encoding="utf-8")
    import ast
    refs = {n.args[0].value for n in ast.walk(ast.parse(src))
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == "hit"
            and n.args and isinstance(n.args[0], ast.Constant)}
    ids = {r["id"] for r in rows} - refs - {r["id"] for r in rows if r["id"].startswith("e1105-")}
    return ids, {r["id"]: r for r in rows}


def main(argv=None):
    p = argparse.ArgumentParser(description="G3 remaining ledger checks")
    p.add_argument("dirs", nargs="+")
    p.add_argument("--json", required=True)
    p.add_argument("--ledger", type=Path)
    p.add_argument("--allow-incomplete", action="store_true")
    a = p.parse_args(argv)
    for d in a.dirs:
        if not os.path.isdir(d):
            p.error(f"not a directory: {d}")
    ledger_problems, by_id = [], {}
    if a.ledger:
        expected, by_id = ledger_expected(a.ledger)
        if expected != set(RULES):
            ledger_problems = [f"台账有而脚本无：{sorted(expected - set(RULES))}", f"脚本有而台账剩余集合无：{sorted(set(RULES) - expected)}"]
    STATS.clear()
    views, problems = load(a.dirs)
    hits, checked, unchecked, manual, external, applicable = evaluate(views)
    if not views:
        problems.append("无结果文件")
    by_mode = defaultdict(int)
    for r in RULES.values():
        by_mode[r["mode"]] += 1
    complete = not problems and not ledger_problems and len(checked) == len(RULES) and not manual
    report = {
        "cases": len(views), "rulesTotal": len(RULES), "byMode": dict(by_mode),
        "hits": hits, "checked": checked, "unchecked": unchecked, "manual": manual, "external": external,
        "applicable": applicable, "stats": STATS, "loadProblems": problems, "ledgerProblems": ledger_problems,
        "complete": complete,
        "rules": [{"id": rid, "mode": r["mode"], "problem": (by_id.get(rid) or {}).get("problem")} for rid, r in RULES.items()],
        "scope": "ledger ids not referenced by ledger-scan.py nor g3-e1105.py; a rule absent from checked is NOT a pass; aid hits are alarms",
    }
    with open(a.json, "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=1)
    print(json.dumps({"cases": len(views), "rules": len(RULES), "checked": len(checked), "unchecked": len(unchecked),
                      "manual": len(manual), "hitRules": sorted(k for k, v in hits.items() if v), "complete": complete,
                      "ledgerProblems": ledger_problems}, ensure_ascii=False))
    return 0 if complete or a.allow_incomplete else 2


if __name__ == "__main__":
    sys.exit(main())
