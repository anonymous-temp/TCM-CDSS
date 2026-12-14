#!/usr/bin/env python3
"""G5 忠实度的合成正反例（2026-12-13）。从仓库根目录运行：python3 -I -B scripts/test-rebuild-g5-faithfulness.py

全部是编造的短文本，不含病历。夹具写在已忽略的 tmp-probe/ 下，跑完删除。g5-parse.mjs 要起 jiti 加载 TS，
这里在 PATH 前放一个同协议的 `node` 替身（只认合规 JSON、缺一个末尾括号的开方稿、按字段并回）。
仅同名药去重专项在安装替身前运行真实编译器；其他真实解析由 test-rebuild-quality.mjs 覆盖。
"""
import hashlib
import importlib.util
import json
import os
import resource
import shutil
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORK = os.path.join(REPO, "tmp-probe", f"g5-test-{os.getpid()}")
SCRIPT = os.path.join(REPO, "scripts", "quality", "g5-faithfulness.py")
dumps = lambda value: json.dumps(value, ensure_ascii=False, separators=(",", ":"))
sha = lambda text: hashlib.sha256(text.encode()).hexdigest()
digest = lambda value: sha(dumps(value))

STUB = r'''
import hashlib, json, re, sys
dumps = lambda v: json.dumps(v, ensure_ascii=False, separators=(",", ":"))
def merge(base, patch, fields):
    out = json.loads(json.dumps(base)); applied = []
    for field in fields:
        keys = field.split("."); src = patch; dst = out; ok = True
        for k in keys[:-1]:
            if not isinstance(src, dict) or k not in src or not isinstance(dst.get(k), dict): ok = False; break
            src = src[k]; dst = dst[k]
        if ok and isinstance(src, dict) and keys[-1] in src and type(src[keys[-1]]) is type(dst.get(keys[-1], src[keys[-1]])):
            dst[keys[-1]] = src[keys[-1]]; applied.append(field)
    if isinstance(patch, dict) and "__leak" in patch: out.update(patch["__leak"])   # 模拟解析器把目标之外的字段也并了进去
    return out if applied == fields else None
rows = []
for row in json.load(sys.stdin):
    content, stage = row.get("content"), row.get("stage")
    if stage == "red_flag_boundary":
        base = row["base"]
        digest = lambda value: hashlib.sha256(dumps(value).encode()).hexdigest()
        rows.append({"digest":digest(base),"flags":digest(["合成风险"]), "gate":"red_flag", "mode":"limited_dose",
                     "formalAdoption":"blocked","row":{"item":"急危重风险尚未排除",
                     "reason":"急危重风险未排除，请先完成急诊或转诊评估；以下辨证供医生参考。",
                     "affects":"辨证与治法待急诊评估后再确认。"},
                     "required":"完成急诊或转诊评估，排除急危重情况",
                     "loop":"急危重风险未排除，请优先完成急诊或转诊评估；以下辨证与治法供医生参考。",
                     "followup":"合成复诊提示。"} if base.get("chiefComplaint")=="合成急症" else None)
        continue
    if stage == "ordinary_collection":
        base = row["base"]
        rows.append({"digest": hashlib.sha256(json.dumps(base,ensure_ascii=False,separators=(",",":")).encode()).hexdigest(),
                     "gate":"needs_information","notice":"补充影响辨证的病程、伴随表现及必要四诊"} if base.get("chiefComplaint")=="咳嗽" else None)
        continue
    if stage == "recorded_triggers":
        # 这里只模拟入参接线，真实极性判据在 test-rebuild-quality 中另跑。
        rows.append(["鼻塞"] if "咳嗽，鼻塞流涕。" in row["base"] and "鼻塞" in row["fields"] else [])
        continue
    reason = row.get("finishReason", "absent")
    if not isinstance(content, str) or not content or reason not in ("absent", "stop", "tool_calls"): rows.append(None); continue
    if stage == "scoped":
        try:
            patch = json.loads(content)
            value = merge(row["base"], patch, row["fields"])
            rows.append({"merged":value,"patch":patch} if row.get("withPatch") else value)
        except ValueError: rows.append(None)
        continue
    recovered = False
    try: value = json.loads(content)
    except ValueError:
        try: value = json.loads(re.sub(r'\}(,"therapy")', r"\1", content, 1))
        except ValueError:
            if stage != "prescribe" or row.get("revision"): rows.append(None); continue
            try: value = json.loads(content + "}"); recovered = True
            except ValueError: rows.append(None); continue
    if not isinstance(value, dict): rows.append(None); continue
    part = "revision" if row.get("revision") else "prescribe"
    if stage == "diagnose":
        part = ("combined" if isinstance(value.get("westernDiagnosis"), dict) else "tcm") if isinstance(value.get("overview"), dict) else "western"
    rows.append({"part": part, "value": value, "recovered": recovered, "digest": hashlib.sha256(dumps(value).encode()).hexdigest()})
    if part == "western" and row.get("westernTransport") and reason=="stop":
        rows[-1]["reviewInput"]={"value":value,"digest":rows[-1]["digest"],"repairs":[],"relocated":[]}
    if part == "tcm" and reason == "stop":
        prefix = json.loads(content)
        for item in prefix.get("pathogenesis",{}).get("symptomClusters", []):
            item["symptoms"] = item["symptoms"][:8]
        if prefix != value:
            rows[-1]["reviewInput"] = {"value":prefix,"digest":hashlib.sha256(dumps(prefix).encode()).hexdigest()}
print(json.dumps(rows))
'''

def load(path, name):
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

closed = load(os.path.join(REPO, "scripts", "quality", "g5-closed-templates.py"), "g5_closed").Closed(REPO)
DROP = closed.drop_reasons()

# ── 一份忠实的候选臂病例 ──────────────────────────────────────────────────────
TCM = {"overview": {"tcmDiseaseName": "咳嗽", "primarySyndrome": "风寒袭肺证", "tcmDiseaseRationale": "咳嗽三日，咯痰色白，属咳嗽范畴。",
                    "tcmDiagnosticRationale": "恶寒无汗，痰白清稀，故为风寒袭肺；不宜使用寒凉。", "overallPathogenesis": "风寒束表，肺气失宣。",
                    "recommendedFormulaDirection": "三拗汤加减",
                    "tcmDifferentials": [{"syndrome": "风热犯肺证", "reason": "痰色不黄，咽不红肿。", "distinguishingPoints": "风热者痰黄口渴。"},
                                         {"syndrome": "燥邪伤肺证", "reason": "并非干咳少痰。", "distinguishingPoints": "燥咳者咽干鼻燥。"}]},
       "pathogenesis": {"chain": [{"pathogenesis": "风寒束表", "therapyDirection": "疏风散寒"}, {"pathogenesis": "肺气失宣", "therapyDirection": "宣肺止咳"}],
                        "uncertainties": [{"item": "痰量多少", "reason": "关系到是否加化痰药。"}]},
       "therapy": {"overallPrinciple": "实则泻之", "overallMethod": "疏风散寒，宣肺止咳"}}
WEST = {"westernDiagnosis": {"primary": {"name": "急性支气管炎", "clinicalRationale": "咳嗽咯痰三日，无气促，符合急性支气管炎。"},
                             "differentials": [{"name": "肺炎", "reason": "无高热气促，暂不支持。"}]},
        "management": {"followupSafetyNet": "请服完本次的药后复诊；如出现气促请及时就医。", "redFlagLoop": "出现呼吸困难须立即就医。",
                       "mustCollect": ["痰量多少"]}}
RX = {"candidate": {"name": "三拗汤加减", "formulaAnalysis": "本方以麻黄宣肺散寒为君；苦杏仁降气止咳为臣；甘草调和诸药为使。",
                    "herbs": [{"name": "麻黄", "dose": "6g", "role": "君", "function": "宣肺散寒"},
                              {"name": "苦杏仁", "dose": "9g", "role": "臣", "function": "降气止咳"},
                              {"name": "甘草", "dose": "3g", "role": "使", "function": "调和诸药"}]},
      "modifications": [{"trigger": "本例已见痰多", "action": "加", "herbName": "半夏", "doseOrHandling": "3g", "reason": "燥湿化痰以治痰多。", "targetPathogenesis": "痰湿阻肺"},
                        {"trigger": "本例已见夜寐不安", "action": "加", "herbName": "远志", "reason": "安神以助睡眠。", "targetPathogenesis": "心神不宁"}],
      "patentAndWestern": [{"type": "patent", "evidenceId": "LOCAL-INST-001", "correspondingProblem": "咳嗽痰多。"},
                           {"type": "patent", "evidenceId": "LOCAL-INST-002", "correspondingProblem": "鼻塞流涕。"}],
      "nonPharma": {"diet": "饮食清淡；忌食生冷。", "lifestyle": "注意保暖，避免受凉。", "precautions": ["服药后避风。", "忌食生冷油腻。"]}}
AUTHORED = {"reviewFocus": "复诊时请说明咳嗽和咯痰的变化。", "efficacyCriteria": "咳嗽减少、痰量变少提示好转。",
            "lifestyle": "注意保暖，多饮温水。", "dimensions": ["睡眠", "精力"], "urgentSigns": ["出现气促加重", "高热不退"],
            "monitoringIndicators": ["咳嗽次数"],
            "timeline": [{"time": "服完药后", "action": "回门诊复诊", "indicators": ["咳嗽次数"], "triggers": ["咳嗽加重时提前复诊"]},
                         {"time": "服药第三天", "action": "自查痰色", "indicators": ["痰色变化"], "triggers": ["痰色转黄时提前复诊"]}]}
FIRST = "请在服完5剂药后复诊"
def timeline(rows=None):
    rows = rows or [{**AUTHORED["timeline"][0], "time": FIRST}, AUTHORED["timeline"][1]]
    return "<!-- FOLLOWUP_TIMELINE_JSON_START -->\n" + dumps(rows) + "\n<!-- FOLLOWUP_TIMELINE_JSON_END -->"
def followup(focus, efficacy, urgent, life, heading="### 整体状态评估（按本例证候选取）", block=None):
    return "\n".join(["<!-- CDSS_RXAUDIT_DISABLED -->", "## 随访管理方案", f"**首次复诊时间**：{FIRST}。", f"**复诊评估重点**：{focus}",
                      f"**疗效评价标准**：{efficacy}", f"**无效或加重的处置预案**：症状加重请及时回门诊复诊。{urgent}", heading,
                      "| 睡眠 | 入睡快慢怎样？ |", "## 生活管理", life, "请不要自行叠加中药或中成药。", block if block is not None else timeline()])
TEMPLATE = followup("复诊时请告诉医生本次主要不适的变化。", "原有不适减轻提示好转。", "如出现高热不退、胸痛或呼吸困难，请立即到急诊就医。",
                    "", "### 整体状态六维评估", timeline([{"time": FIRST, "action": "按时复诊，把服药后的变化和不适告诉医生", "indicators": [], "triggers": []}]))
def wire(text):
    body, rest = text.split("<!-- FOLLOWUP_TIMELINE_JSON_START -->",1)
    items, tail = rest.split("<!-- FOLLOWUP_TIMELINE_JSON_END -->",1)
    return (body+tail).strip(), json.loads(items)

def template_hashes(text=TEMPLATE):
    import re
    text = wire(text)[0] if "<!-- FOLLOWUP_TIMELINE_JSON_START -->" in text else text
    return [sha(s.strip()) for s in re.split(r"[。；;！!？?\n]", re.sub(r"<!--[\s\S]*?-->", "", text)) if s.strip()]
ASSESS = followup(AUTHORED["reviewFocus"], AUTHORED["efficacyCriteria"], "如出现气促加重、高热不退，请立即到急诊就医。", AUTHORED["lifestyle"])

def delivered_diagnose():
    out = json.loads(dumps({**TCM, **WEST}))
    out["pathogenesis"]["summary"] = "风寒束表；肺气失宣"
    out["westernDiagnosis"]["primary"]["supportingFacts"] = [WEST["westernDiagnosis"]["primary"]["clinicalRationale"]]
    return out
def delivered_prescribe():
    cand = json.loads(dumps(RX["candidate"]))
    return {"formula": {"candidates": [cand], "modifications": [json.loads(dumps(RX["modifications"][0]))],
                        "modificationReview": {"submittedCount": 2, "retainedCount": 1, "droppedCount": 1,
                                               "droppedReasons": [{"code": "incidental_sedative", "message": DROP["incidental_sedative"], "count": 1}]}},
            "nonPharma": json.loads(dumps(RX["nonPharma"]))}
def with_medicines(out):
    out["formula"]["patentAndWestern"] = [{**row, "name": name} for row, name in zip(json.loads(dumps(RX["patentAndWestern"])), ("止咳合剂", "通窍颗粒"))]
    return out

class Case:
    """一个病例目录。mutate 在写盘前改动（d 交付、t trace、r 回执）。"""
    def __init__(self, name):
        self.dir = os.path.join(WORK, name)
        shutil.rmtree(self.dir, ignore_errors=True)
        os.makedirs(os.path.join(self.dir, "trace", "decisions"))
        ok = {"status": 200, "ended": True}
        self.out = {"key": "x", "run": 1, "diagnose": {**ok, "structured": delivered_diagnose()},
                    "prescribe": {**ok, "structured": with_medicines(delivered_prescribe())}, "assess": {**ok, "content": ASSESS}}
        base = {"key": "x", "run": 1, "status": 200, "finishReason": "stop"}
        self.trace = {
            "tcm": {**base, "t": 1, "stage": "diagnose", "sys": "你是中医CDSS的辨病辨证模块", "content": dumps(TCM)},
            "west": {**base, "t": 2, "stage": "diagnose", "sys": "你是门诊 CDSS 的西医诊断", "content": dumps(WEST)},
            "rx": {**base, "t": 3, "stage": "prescribe", "sys": "你为医生写一份候选处方", "content": dumps(RX)},
            "m05": {**base, "t": 6, "stage": "assess", "sys": "你是中医门诊随访方案的撰写者。", "content": dumps(AUTHORED)},
        }
        self.receipts = {"followup": {"key": "x", "run": 1, "t": 7, "stage": "assess", "part": "followup",
                                      "sentences": template_hashes(), "source": sha(dumps(AUTHORED))}}
    def write(self):
        stage = self.out["assess"]
        if "<!-- FOLLOWUP_TIMELINE_JSON_START -->" in stage["content"]:
            stage["content"], stage["timelineItems"] = wire(stage["content"])
        self.receipts["followup"].setdefault("digest", sha(dumps([stage["content"], stage.get("timelineItems")])))
        self.receipts["followup"].setdefault("templateTimeline", sha(dumps(wire(TEMPLATE)[1])))
        with open(os.path.join(self.dir, "x.r1.json"), "w") as f:
            json.dump(self.out, f, ensure_ascii=False)
        for name, row in self.trace.items():
            with open(os.path.join(self.dir, "trace", name + ".json"), "w") as f:
                json.dump(row, f, ensure_ascii=False)
        for name, row in self.receipts.items():
            with open(os.path.join(self.dir, "trace", "decisions", name + ".json"), "w") as f:
                json.dump(row, f, ensure_ascii=False)
        return self

RESULTS = []
PEAK = {"bytes": 0}
def run(case, *flags, strict=True):
    report = os.path.join(case.dir, "report.json")
    proc = subprocess.run([sys.executable, "-I", "-B", SCRIPT, case.dir, "--json", report, *(["--strict"] if strict else []), *flags],
                          capture_output=True, text=True, cwd=REPO, env={**os.environ, "PATH": os.path.join(WORK, "bin") + os.pathsep + os.environ["PATH"]})
    PEAK["bytes"] = max(PEAK["bytes"], len(proc.stdout) + len(proc.stderr) + (os.path.getsize(report) if os.path.exists(report) else 0))
    summary = json.load(open(report))[case.dir]["summary"] if os.path.exists(report) and proc.returncode in (0, 1) and "Traceback" not in proc.stderr else None
    return proc.returncode, summary, proc.stderr

def check(label, case, expect_exit, *flags, blocking=None, absent=None, where=None):
    """where: (段落, 计数名, 期望值)。blocking：必须出现的阻断原因；absent：不得出现的阻断原因前缀。"""
    code, summary, stderr = run(case.write(), *flags)
    problems = []
    if code != expect_exit:
        problems.append(f"exit {code} != {expect_exit}")
    if summary is None:
        problems.append("no report: " + stderr[-300:])
    else:
        for reason in blocking or []:
            if reason not in summary["blocking"]:
                problems.append(f"blocking lacks {reason}: {sorted(summary['blocking'])}")
        for prefix in absent or []:
            if any(k.startswith(prefix) for k in summary["blocking"]):
                problems.append(f"unexpected {prefix}: {sorted(summary['blocking'])}")
        if where:
            got = summary["sentence_in_raw"].get(where[0], {}).get(where[1], 0)
            if got != where[2]:
                problems.append(f"{where[0]}.{where[1]} = {got}, expected {where[2]}")
    RESULTS.append((label, not problems, "; ".join(problems)))
    return summary

def variant(name, mutate):
    case = Case(name)
    mutate(case)
    return case

def ingress_tests():
    """纯内存核对 JS 重放与 G5 逐句来源之间的合同。真实 schema/拼接由质量总套件跑。"""
    import collections
    from copy import deepcopy
    g5 = load(SCRIPT,"g5_ingress")
    def expect(label, ok):
        RESULTS.append(("M04 入口："+label, bool(ok), "unexpected replay result"))
    def trace(index,value):
        return {"id":str(index),"content":dumps(value),"value":value,"digest":digest(value),
                "part":"prescribe","finishReason":"stop","t":index}
    def discard(index,value,reason="schema"):
        return {"index":index,"reason":reason,"digest":digest(value)}
    raw = deepcopy(RX)
    discarded = {"herbName":"不合规","reason":"不能引用的理由。"}
    raw["candidate"]["modifications"] = [discarded,*raw.pop("modifications"),None]
    raw["candidate"]["nonPharma"] = raw.pop("nonPharma")
    raw["lifestyle"] = raw["candidate"]["nonPharma"].pop("lifestyle")
    medicine = {"type":"bad","evidenceId":"弃用药","correspondingProblem":"被删的药品说明。"}
    treatment = {"projectCode":"弃用项目","targetRef":"P1"}
    raw["patentAndWestern"].insert(1,medicine)
    raw["tcmTreatments"] = [treatment]
    clean = deepcopy(RX)
    clean["nonPharma"]["tcmTreatments"] = []
    other, first = trace(1, clean), trace(2,raw)
    first["normalization"] = digest(clean)
    decision = {"part":"prescribe","digest":digest(raw),"t":6,"decision":True,
                "source":{"initial":digest(raw),"normalized":digest(clean),"steps":[]}}
    parsed = {"digest":digest(raw),"normalized":digest(clean),"value":clean,
              "rows":{"modifications":{"kept":[1,2],"dropped":[discard(0,discarded),discard(3,None)]},
                      "patentAndWestern":{"kept":[0,2],"dropped":[discard(1,medicine)]},
                      "tcmTreatments":{"kept":[],"dropped":[discard(0,treatment)]}}}
    def verify(receipt=decision, drafts=(other,first), result=parsed):
        pair = g5.prescription_chain(receipt,drafts)
        return g5.replayed_prescription(receipt,pair[1],result) if pair else None
    chosen = verify()
    expect("胜出稿与较早归一后同文的落选稿区分",chosen and chosen["id"]=="2" and chosen["value"]==clean)
    if not chosen:
        return
    rows = chosen["_scoped"]
    for name, target, origin in [
        ("上提数组与原下标",("modifications",0,"reason"),("candidate","modifications",1,"reason")),
        ("上提调护",("nonPharma","diet"),("candidate","nonPharma","diet")),
        ("根上调护字段",("nonPharma","lifestyle"),("lifestyle",)),
        ("成药保留行",("patentAndWestern",1,"correspondingProblem"),("patentAndWestern",2,"correspondingProblem")),
    ]:
        expect(name,rows.get(target)==("2",origin))
    expect("根上同名调护字段不能覆盖原始归属",g5.original_m04_path(
        {**raw,"diet":clean["nonPharma"]["diet"]},("nonPharma","diet"))==("candidate","nonPharma","diet"))
    expect("三类删除各保留原位置及行摘要",len(chosen["_ingress"])==4 and
           {r["digest"] for r in chosen["_ingress"]}=={digest(x) for x in (discarded,None,medicine,treatment)})
    for label, edit in {
        "原摘要为归一后字节":lambda r:r.update(digest=digest(clean)),
        "用同文稿作胜出来源":lambda r:r["source"].update(initial=digest(clean)),
        "缺清洗摘要":lambda r:r["source"].pop("normalized"),
        "空清洗摘要":lambda r:r["source"].update(normalized=None),
        "多余字段":lambda r:r["source"].update(drops=[]),
        "空步骤伪装同文清洗":lambda r:r["source"].update(normalized=digest(raw)),
    }.items():
        altered = deepcopy(decision)
        edit(altered)
        expect(label, verify(altered) is None)
    expect("多份原文完全相同无法定位调用",verify(drafts=[first,{**first,"id":"3","t":3}]) is None)
    expect("失败响应不算底稿",verify(drafts=[{**first,"finishReason":"length"}]) is None)
    expect("跨时间窗",verify(drafts=[{**first,"t":7}]) is None)
    for label,edit in {
        "缺治疗项目复算":lambda r:r["rows"].pop("tcmTreatments"),
        "删行下标重复":lambda r:r["rows"]["modifications"]["dropped"].append(discard(0,discarded)),
        "删行漏计":lambda r:r["rows"]["modifications"]["dropped"].pop(),
        "以布尔值冒充原位置":lambda r:r["rows"]["modifications"]["kept"].__setitem__(0,True),
        "原行顺序变化":lambda r:r["rows"]["modifications"]["kept"].reverse(),
        "清洗后串改行号":lambda r:r["rows"]["patentAndWestern"]["dropped"][0].update(index=0),
        "删行摘要被替换":lambda r:r["rows"]["tcmTreatments"]["dropped"][0].update(digest="a"*64),
        "原因不在闭集":lambda r:r["rows"]["tcmTreatments"]["dropped"][0].update(reason="judge"),
        "清洗后伪造原句":lambda r:r["value"]["nonPharma"].update(exercise="自动补入的文字"),
        "借用已删行":lambda r:r["value"]["modifications"].__setitem__(0,discarded),
        "另一次清洗结果":lambda r:r.update(normalized="b"*64),
    }.items():
        altered = deepcopy(parsed)
        edit(altered)
        expect(label,verify(result=altered) is None)
    for mode in ("no receipt","raw choice","duplicate raw","legacy normalized collision"):
        failures = collections.Counter()
        choice = {k:v for k,v in decision.items() if k!="source"}
        drafts = [first] if mode=="no receipt" else [first,choice]
        if mode=="duplicate raw":
            drafts = [other,{**other,"id":"3","t":3},{**choice,"digest":digest(clean)}]
        if mode=="legacy normalized collision":
            drafts = [other,first,{**choice,"digest":digest(clean)}]
        selected,_ = g5.selected_calls(drafts,failures)
        expect("禁止绕过入口回执 "+mode,not selected and failures.get("unmatched.prescribe")==1)
    patch = trace(3,{"candidate":{**clean["candidate"],"formulaAnalysis":"新方义。"},"modifications":[discarded]})
    mid = {**clean,"candidate":patch["value"]["candidate"]}
    chain = deepcopy(decision)
    chain.update(digest=digest(mid))
    chain["source"]["steps"].append({"base":digest(clean),"patch":patch["digest"],"result":digest(mid),"doseIndex":None})
    adopted = verify(chain,[first,patch],{**parsed,"digest":digest(mid),"value":mid})
    expect("拼接保留的是归一后的根上数组",adopted and adopted["value"]["modifications"]==clean["modifications"])
    expect("方义来自补丁，其他字段仍来自初稿",adopted and
           adopted["_scoped"][("candidate","formulaAnalysis")][0]=="3" and
           adopted["_scoped"][("modifications",0,"reason")]==("2",("candidate","modifications",1,"reason")))
    expect("不是返回摘要就信任拼接体",verify(chain,[first,patch],{**parsed,"digest":digest(mid)}) is None)
    expect("丢了补丁调用",verify(chain,[first],{**parsed,"digest":digest(mid),"value":mid}) is None)
    shown = with_medicines(delivered_prescribe())
    missing,issues = collections.Counter(),collections.Counter()
    g5.review_ingress(chosen,shown,{},missing,issues)
    expect("编译器只记录清洗后加减",not missing and not issues)
    shown["formula"]["modificationReview"]["submittedCount"] += 1
    shown["formula"]["patentAndWestern"].append(medicine)
    shown["nonPharma"]["tcmTreatments"]=[treatment]
    g5.review_ingress(chosen,shown,{},missing,issues)
    expect("不能拿无关的后置台账充抵",missing=={"prescribe.ingressLedger":1})
    expect("删去成药与治疗后再引入",issues=={"prescribe.ingressReintroduced.patentAndWestern":1,
                                    "prescribe.ingressReintroduced.tcmTreatments":1})

    # 同一键写在两个位置。即使校验后整组为空，也不能以此反推模型没有交过这一组。
    for path in g5.M04_ARRAYS:
        field = path[-1]
        displaced = ("candidate",field) if len(path)==1 else (field,)
        base = deepcopy(clean)
        base["nonPharma"]["tcmTreatments"] = [{"projectCode":"A","targetRef":"P1"},{"projectCode":"B","targetRef":"P2"}]
        def prepare(raw, working):
            draft = trace(2,raw)
            draft["normalization"] = digest(working)
            choice = {**decision,"digest":digest(raw),"key":"x",
                      "source":{"initial":digest(raw),"normalized":digest(working),"steps":[]}}
            proof = {"digest":digest(raw),"normalized":digest(working),"value":working,
                     "rows":{p[-1]:{"kept":list(range(len(g5.lookup(working,p)))),"dropped":[]} for p in g5.M04_ARRAYS}}
            return draft, choice, proof
        for lift in (True,False):
            label = field+(" 提升唯一非空" if lift else " 去除错位空组")
            duplicate = deepcopy(base)
            standard = g5.lookup(duplicate,path[:-1])
            extra = g5.lookup(duplicate,displaced[:-1])
            extra[field] = standard[field] if lift else []
            if lift:
                standard[field] = []
            draft,choice,proof = prepare(duplicate,base)
            tag = ("lifted_m04_nonempty_array:" if lift else "removed_m04_empty_shadow:")+field
            proof["rows"][field]["shadow"] = tag
            def replay(result=proof,pipeline="v2"):
                return g5.replayed_prescription(choice,[draft],result,pipeline=pipeline)
            result = replay()
            expected = displaced if lift else path
            expect(label+" 归位后原句逐项回到唯一来源",result and all(
                result["_scoped"][origin]==("2",(*expected,*origin[len(path):]))
                for origin,_,_ in g5.leaves(base) if origin[:len(path)]==path))
            expect(label+" v1 不得借用",replay(pipeline="v1") is None)
            expect(label+" 未知管线不得借用",replay(pipeline=None) is None)
            forged = deepcopy(proof)
            forged["rows"][field].pop("shadow")
            expect(label+" 缺同版归位证据",replay(forged) is None)
            forged["rows"][field]["shadow"] = "stripped_unknown_key:/candidate/"+field
            expect(label+" 多余键剥离不等于提升或删空组",replay(forged) is None)
            issues = collections.Counter()
            selected,_ = g5.selected_calls([draft,{**choice,"_repaired":result}],issues,pipeline="v2")
            expect(label+" 无额外缺证",selected==[result] and not issues)
            if not lift:
                continue
            # 旧入口留下空根。即使能找到原稿，也不能假称错位的两行没有出现过。
            empty = deepcopy(base)
            g5.lookup(empty,path[:-1])[field] = []
            _,old,old_proof = prepare(duplicate,empty)
            old_proof["rows"][field]["shadow"] = tag
            expect(label+" 不复用旧清洗摘要",g5.prescription_chain(old,[draft]) is None)
            expect(label+" 不能凭空数组伪装清洗成功",
                   g5.replayed_prescription(old,[draft],old_proof,pipeline="v2") is None)
            issues,unresolved = collections.Counter(),[]
            selected,_ = g5.selected_calls([draft,old],issues,pipeline="v2",unresolved=unresolved)
            expect(label+" 旧稿两条缺证逐条报告且不输出原文",not selected and
                   issues["prescribe.ingressUnverified."+field]==2 and issues["unmatched.prescribe"]==1 and
                   unresolved==[{"key":"x","call":"2","path":displaced,"index":i,"reason":"unverified",
                                 "digest":digest(item)} for i,item in enumerate(extra[field])])
            issues = collections.Counter()
            selected,_ = g5.selected_calls([{**draft,"normalization":None}],issues,pipeline="v2")
            expect(label+" 无回执也不得直接取单稿",not selected and issues["prescribe.ingressUnverified."+field]==2)
            partial = deepcopy(duplicate)
            g5.lookup(partial,displaced[:-1])[field].insert(0,discarded)
            d,c,r = prepare(partial,base)
            r["rows"][field] = {"shadow":tag,"kept":[1,2],"dropped":[discard(0,discarded)]}
            actual = g5.replayed_prescription(c,[d],r,pipeline="v2")
            expect(label+" 归位后逐行删除仍记录原下标",actual and
                   actual["_ingress"]==[{**discard(0,discarded),"call":"2","path":displaced}])
            r["rows"][field]["dropped"].clear()
            expect(label+" 归位后的删行漏记",g5.replayed_prescription(c,[d],r,pipeline="v2") is None)
            for bad in (deepcopy(extra[field]),[discarded],None,{}):
                conflict = deepcopy(duplicate)
                g5.lookup(conflict,path[:-1])[field] = bad
                d,c,r = prepare(conflict,base)
                r["rows"][field]["shadow"] = tag
                expect(label+" 双非空或错型不拼接 "+str(type(bad)),g5.replayed_prescription(c,[d],r,pipeline="v2") is None)
                issues = collections.Counter()
                selected,_ = g5.selected_calls([d,c],issues,pipeline="v2")
                expect(label+" 非唯一来源独立分类",not selected and issues["prescribe.ingressConflict."+field]>0)
    care = {**clean["nonPharma"], "emotion":"保持心情舒畅。"}
    full = {**clean, "nonPharma":care}
    for tag, left, right, prefix in [
        ("lifted_m04_nonempty_object", {}, care, ("candidate","nonPharma")),
        ("removed_m04_empty_shadow", care, {}, ("nonPharma",)),
        ("removed_m04_identical_shadow", care, dict(reversed(list(care.items()))), ("nonPharma",)),
    ]:
        original = {**clean, "nonPharma":left, "candidate":{**clean["candidate"], "nonPharma":right}}
        draft,choice,proof = prepare(original,full)
        def verify(payload=proof, source=draft, mode="v2"):
            return g5.replayed_prescription(choice,[source],payload,pipeline=mode)
        expect(tag+" 缺整栏证据",verify() is None)
        proof["rows"]["tcmTreatments"]["careShadow"] = tag+":nonPharma"
        checked = verify()
        expect(tag+" 按原始层级定位",checked and checked["_scoped"][("nonPharma","diet")]==("2",(*prefix,"diet")))
        expect(tag+" v1 不得借用",verify(mode="v1") is None)
        for change in (None, [], {"diet":"另一段"}, {**care,"precautions":care["precautions"][::-1]}):
            forged = deepcopy(draft)
            forged["value"]["candidate"]["nonPharma"] = change
            expect(tag+" 错型或冲突",verify(source=forged) is None)
        altered = deepcopy(proof)
        altered["value"]["nonPharma"]["precautions"] = []
        expect(tag+" 缺行",verify(altered) is None)
        altered = deepcopy(proof)
        altered["rows"]["tcmTreatments"]["careShadow"] = "stripped_unknown_key:/candidate/nonPharma"
        expect(tag+" 不承认未知键剥离",verify(altered) is None)

    double = deepcopy(clean)
    double["candidate"]["nonPharma"] = double["nonPharma"]
    issues = collections.Counter()
    selected,_ = g5.selected_calls([trace(2,double)],issues,pipeline="v2")
    expect("两份不完整的调护对象即使同文仍拒绝",not selected and issues["prescribe.ingressConflict.nonPharma"]==1)


def shadow_pipeline_tests():
    """初次读取和复算须使用同份测量的管线。伪造调用、回执的 pipeline 均无效。"""
    from copy import deepcopy
    g5 = load(SCRIPT,"g5_shadow_pipeline")
    clean = deepcopy(RX)
    clean["nonPharma"]["tcmTreatments"] = []
    raw = deepcopy(clean)
    raw["candidate"]["modifications"],raw["modifications"] = raw["modifications"],[]
    old = {**clean,"modifications":[]}
    groups = {"modifications":{"kept":[0,1],"dropped":[],"shadow":"lifted_m04_nonempty_array:modifications"},
              "patentAndWestern":{"kept":[0,1],"dropped":[]},"tcmTreatments":{"kept":[],"dropped":[]}}
    for pipeline, stale in (("v2",False),("v1",False),(None,False),("v2",True)):
        name = "shadow-pipeline-"+str(pipeline)+("-stale" if stale else "")
        case = Case(name)
        case.out["measurement"] = {"pipeline":pipeline}
        forged = "v1" if pipeline=="v2" else "v2"
        case.trace["rx"].update(content=dumps(raw),pipeline=forged)
        case.receipts["rx"] = {"key":"x","run":1,"t":4,"stage":"prescribe","part":"prescribe",
            "pipeline":forged,"digest":digest(raw),"source":{"initial":digest(raw),"steps":[],
            "normalized":digest(old if stale else clean)}}
        seen = []
        def parse(requests):
            replies = []
            for r in requests:
                if r["stage"] in ("prescribe","m04_repair"):
                    seen.append((r["stage"],r.get("pipeline")))
                    if r["stage"]=="prescribe":
                        replies.append({"part":"prescribe","value":raw,"digest":digest(raw),"normalization":digest(clean)})
                    else:
                        replies.append({"value":clean,"rows":groups,"digest":digest(raw),"normalized":digest(clean)})
                elif r["stage"]=="diagnose":
                    value = json.loads(r["content"])
                    replies.append({"part":"western" if "westernDiagnosis" in value else "tcm",
                                    "value":value,"digest":digest(value)})
                else:
                    replies.append(None)
            return replies
        evidence = []
        summary = g5.audit(case.write().dir,parse=parse,evidence=evidence)["summary"]
        expected = [("prescribe",pipeline)] + ([] if stale else [("m04_repair",pipeline)])
        RESULTS.append((name+" uses measured pipeline",seen==expected,str(seen)))
        if pipeline=="v2" and not stale:
            ok = (not summary["blocking"] and any(r.get("call")=="rx" and r.get("raw")=="candidate/modifications/0/reason"
                                               for r in evidence))
        else:
            ok = (summary["missing_main"].get("prescribe.ingressUnverified.modifications")==2
                  and len(summary.get("m04_input_unresolved",[]))==2 and not summary.get("m04_input_drops")
                  and not any(r.get("call")=="rx" for r in evidence))
        RESULTS.append((name+" requires replay before attribution",ok,str(summary["blocking"])))


def western_receipt_tests():
    """真实 JS 的语法、校验与拼接另由 test-rebuild-g5-western-receipt.mjs 调用。"""
    from copy import deepcopy
    g5 = load(SCRIPT,"g5_western")
    nested = {"westernDiagnosis":{**WEST["westernDiagnosis"],"management":WEST["management"]}}
    stripped = {"westernDiagnosis":WEST["westernDiagnosis"]}
    patch_value = {"westernDiagnosis":{"primary":{"clinicalRationale":"修订合成依据。"}}}
    model = "deepseek-v4-flash"
    session = "c"*32
    def example(name, *, scoped=False, mode="nested"):
        case = Case("western-receipt-"+name)
        case.trace["west"].update(task=None,stream=False,model=model,sections=[["并行分工·西医半",14]],
                                  content=dumps(nested)[:-1]+"]")
        receipt = case.receipts["west"] = {"key":"x","run":1,"stage":"diagnose","part":"western","t":5,
                                            "digest":digest(WEST)}
        if scoped:
            case.trace["patch"] = {**case.trace["west"],"sys":"你是中医CDSS辨病辨证结果的修订器。",
                                   "t":4,"sections":[],"content":dumps(patch_value)}
            receipt.update(fields=["westernDiagnosis.primary.clinicalRationale"],source=digest(patch_value))
            primary = case.out["diagnose"]["structured"]["westernDiagnosis"]["primary"]
            primary.update(clinicalRationale="修订合成依据。",supportingFacts=["修订合成依据。"])
        if mode=="syntax":
            case.trace["west"]["content"] = dumps(WEST)+"}"
        if mode=="old":
            receipt["digest"] = digest(stripped)
        for item in case.trace.values():
            item["processSession"]=session
        case.out["measurement"]={"pipeline":"v2","processSession":session,
            "traceRequests":[{"id":name,"stage":row["stage"]} for name,row in case.trace.items()]}
        return case
    def parse(requests):
        replies = []
        for r in requests:
            if r["stage"]=="scoped":
                assert r["base"]==WEST and r["westernTransport"] and r["pipeline"]=="v2" and r["finishReason"]=="stop"
                merged = deepcopy(WEST)
                merged["westernDiagnosis"]["primary"].update(patch_value["westernDiagnosis"]["primary"])
                replies.append({"patch":patch_value,"merged":merged})
            elif r.get("westernTransport"):
                assert r["westernTransport"]=={"task":None,"model":model} and r["pipeline"]=="v2"
                raw, repairs = nested, ["mismatched_closer","lifted_m03_western_management"]
                if r["content"]==dumps(WEST)+"}":
                    raw, repairs = WEST, ["trailing_extra_closers"]
                if r["content"]=="extra":
                    raw, repairs = {**WEST,"extra":["不得丢弃"]}, ["stripped_unknown_key://extra"]
                if r["content"]=="trim":
                    raw, repairs = deepcopy(WEST), ["max_items:/management/mustCollect"]
                    raw["management"]["mustCollect"].extend(["被截断一","被截断二"])
                if r["content"]=="invented":
                    raw = deepcopy(nested)
                    raw["westernDiagnosis"]["management"]["redFlagLoop"]="其他内容"
                replies.append({"part":"western","value":raw,"digest":digest(raw),
                    "reviewInput":{"digest":digest(WEST),"value":deepcopy(WEST),"repairs":repairs,"relocated":[]}})
            elif r["stage"] in ("diagnose","prescribe"):
                # 即使通用解析器给出同文结果，未绑定的调用也不能混入实测西医候选。
                part = "tcm" if r["content"]==dumps(TCM) else "prescribe" if r["stage"]=="prescribe" else "western"
                value = {"tcm":TCM,"prescribe":RX,"western":WEST}[part]
                replies.append({"part":part,"digest":digest(value),"value":value})
            else:
                replies.append(None)
        return replies
    def inspect(case):
        evidence = []
        summary = g5.audit(case.write().dir,parse=parse,evidence=evidence)["summary"]
        return summary,evidence
    def expect(label, ok, summary):
        RESULTS.append(("M03 西医回执："+label,bool(ok),str(summary["blocking"])))
    for mode in ("syntax","nested"):
        for scoped in (False,True):
            label = mode+str(scoped)
            summary,evidence=inspect(example(label,scoped=scoped,mode=mode))
            rows=summary.get("m03_western_inputs",[])
            prefix="westernDiagnosis/" if mode=="nested" else ""
            expect(label,not summary["blocking"] and len(rows)==1 and rows[0]["verified"]
                   and any(r.get("raw")==prefix+"management/redFlagLoop" and r.get("call")=="west" for r in evidence)
                   and any(r.get("raw")=="westernDiagnosis/primary/clinicalRationale"
                           and r.get("call")==("patch" if scoped else "west") for r in evidence),summary)
    summary,evidence=inspect(example("old",mode="old"))
    expect("旧稿管理栏被剥离，禁止借新版回填",summary["blocking"].get("missing.western.managementRemoved")==1 and
           summary["m03_western_inputs"][0]["drops"]==[{"path":["westernDiagnosis","management"],"digest":digest(WEST["management"])}]
           and not any(r.get("call")=="west" for r in evidence),summary)
    for variant,count in (("extra",1),("trim",2)):
        c=example(variant)
        c.trace["west"]["content"]=variant
        summary,_=inspect(c)
        expect(variant,summary["blocking"].get("missing.western.inputDropped")==count
               and len(summary["m03_western_inputs"][0]["drops"])==count,summary)
    for label,field,value in (("错误任务","task","m03_tcm"),("中医分工","sections",[["并行分工·中医半",10]]),
                              ("无章节","sections",[]),("截断","finishReason","length"),("未记结束","finishReason",None),
                              ("旧进程","processSession","b"*32),("流式","stream",True),("缓存回放","replay",True),
                              ("内容变化","content","invented"),("迟到","t",6)):
        c=example(label)
        c.trace["west"][field]=value
        c.trace["west"]["reviewInput"]={"value":WEST,"digest":digest(WEST)}
        c.trace["west"]["_western"]=True
        summary,_=inspect(c)
        expect(label,summary["blocking"].get("missing.unmatched.western"),summary)
    for label in ("duplicate","no-receipt","wrong-digest","manifest","patch-model","patch-session","patch-order","patch-length"):
        c=example(label,scoped=label.startswith("patch"))
        manifest=c.out["measurement"]["traceRequests"]
        if label=="duplicate":
            c.trace["second"]={**c.trace["west"],"content":dumps(WEST)+"}"}
            manifest.append({"id":"second","stage":"diagnose"})
        elif label=="no-receipt":
            c.receipts.pop("west")
        elif label=="wrong-digest":
            c.receipts["west"]["digest"]=digest(nested)
        elif label=="manifest":
            manifest.pop(1)
        elif label=="patch-model":
            c.trace["patch"]["model"]="other"
        elif label=="patch-session":
            c.trace["patch"]["processSession"]="d"*32
        elif label=="patch-order":
            manifest.reverse()
        else:
            c.trace["patch"]["finishReason"]="length"
        summary,_=inspect(c)
        key = "missing.unmatched.scoped.western" if label.startswith("patch") else "missing.unmatched.western"
        expect(label,summary["blocking"].get(key),summary)


def adoption_tests():
    """不写盘。逐一去掉或更换调用、会话、正文、补丁来源。"""
    import collections
    from copy import deepcopy
    g5 = load(SCRIPT,"g5_adoption")
    def expect(label, ok):
        RESULTS.append(("M04 采纳："+label, bool(ok), "invalid binding outcome"))
    session = "d"*32
    def call(ident, value, t):
        return {"id":ident,"value":value,"content":dumps(value),"t":t,"processSession":session,
                "status":200,"finishReason":"stop","stage":"prescribe","part":"prescribe",
                "key":"x","run":1,"digest":digest(value)}
    def decide(drafts, receipt):
        # 收到的真实模型调用清单独立于采纳回执。
        captured = {r["id"]:{**r,"draft":sha(r["content"])} for r in drafts}
        measurement = {"processSession":session, "traceRequests":[{"id":r["id"], "stage":"prescribe"} for r in drafts]}
        return ["x",measurement,captured,[*drafts,receipt],None]
    def issue(args):
        key,measurement,captured,calls,_=args
        selected,_=g5.selected_calls(calls,collections.Counter(),pipeline="v2")
        return g5.prescription_adoption_issue(key,measurement,captured,calls,selected)
    first = call("01",RX,1)
    receipt = {"decision":True,"key":"x","stage":"prescribe","part":"prescribe","run":1,
               "processSession":session,"digest":digest(RX),"callIds":["01"],"t":6}
    fixture=decide([first],receipt)
    expect("单稿唯一来源",issue(fixture) is None)
    for name, mutate in {
        "删除决策":lambda a:a[3].pop(),
        "重复决策":lambda a:a[3].append(a[3][-1]),
        "另一轮":lambda a:a[3][-1].update(run=2),
        "布尔轮次":lambda a:a[3][-1].update(run=True),
        "会话被替换":lambda a:a[3][-1].update(processSession="c"*32),
        "缺少调用清单":lambda a:a[1].pop("traceRequests"),
        "清单阶段错误":lambda a:a[1]["traceRequests"][0].update(stage="assess"),
        "调用会话错误":lambda a:a[2]["01"].update(processSession="e"*32),
        "回放调用":lambda a:a[2]["01"].update(replay=True),
        "归属到另一病例":lambda a:a[2]["01"].update(key="y"),
        "采集文件缺失":lambda a:a[2].pop("01"),
        "采纳正文被替换":lambda a:a[2]["01"].update(draft="0"*64),
        "无成功原文":lambda a:a[2]["01"].pop("draft"),
        "旧回执未记来源":lambda a:a[3][-1].pop("callIds"),
        "空编号":lambda a:a[3][-1].update(callIds=[None]),
        "未知调用":lambda a:a[3][-1].update(callIds=["02"]),
        "重复调用":lambda a:a[3][-1].update(callIds=["01","01"]),
        "决策早于响应请求":lambda a:a[3][-1].update(t=0),
    }.items():
        altered = deepcopy(fixture)
        mutate(altered)
        expect(name, issue(altered) is not None)
    twin=call("02",RX,2)
    for receipts in ([],[receipt]):
        rows, _ = g5.selected_calls([first,twin,*receipts],collections.Counter(),pipeline="v2")
        expect("同文重复调用不按最后一次选稿，决策数="+str(len(receipts)),not rows)
    invisible=decide([first,twin],receipt)
    del invisible[3][1]  # 提示词不在已知名单，仍必须用原始调用清单核对唯一性。
    expect("漏掉一份同文请求也不能猜",issue(invisible)=="rawCall")
    clean={**RX,"modifications":[]}
    first={**first,"normalization":digest(clean)}
    patch=call("02",{"candidate":{**RX["candidate"],"formulaAnalysis":"补丁方义。"}},2)
    mid={**clean,**patch["value"]}
    revised=deepcopy(mid)
    revised["candidate"]["herbs"][0]["dose"]="5g"
    dose=call("03",{"candidate":{"herbs":[revised["candidate"]["herbs"][0]]}},3)
    steps=[{"base":digest(clean),"result":digest(mid),"patch":patch["digest"],"doseIndex":None},
           {"base":digest(mid),"result":digest(revised),"patch":dose["digest"],"doseIndex":0}]
    for n in (0,1,2):
        drafts=[first,patch,dose][:n+1]
        choice={**receipt,"digest":steps[n-1]["result"] if n else receipt["digest"],
                "source":{"initial":receipt["digest"],"normalized":digest(clean),"steps":steps[:n]},
                "callIds":[r["id"] for r in drafts]}
        original = {**first,"_draft_ids":choice["callIds"].copy()}
        choice["_repaired"]=original
        fixture=decide(drafts,choice)
        expect("首稿清洗后拼接次数 "+str(n),issue(fixture) is None)
        if n:
            for label,change in {
                "删除补丁调用编号":lambda v:v[3][-1]["callIds"].pop(),
                "重排声明":lambda v:v[3][-1]["callIds"].reverse(),
                "重排原始调用清单":lambda v:v[1]["traceRequests"].reverse(),
                "借补丁正文":lambda v:v[2]["02"].update(draft=digest(clean)),
            }.items():
                invalid=deepcopy(fixture)
                change(invalid)
                expect(label+str(n),issue(invalid) is not None)


def prescription_row_tests():
    """合成行的正反对照。只调用审核函数，不创建目录、不运行外部解析器。"""
    from collections import Counter
    g5 = load(SCRIPT,"g5_rows")
    def expect(label,ok):
        RESULTS.append(("M04 逐行取证："+label, bool(ok), "unexpected row audit result"))
    base = {"herbName":"甲","trigger":"本例已见鼻塞","actionType":"add","dose":"3g","reason":"合成理由"}
    shown = {"herbName":"甲","trigger":base["trigger"],"action":"加","doseOrHandling":"3g","reason":base["reason"]}
    def review(original, rows):
        ledger = {"submittedCount":len(rows),"retainedCount":len(rows),"droppedCount":0,"droppedReasons":[]}
        delivered = {"formula":{"modifications":rows,"modificationReview":ledger}}
        missing, violations = Counter(),Counter()
        valid = g5.review_deletions(delivered,{"modifications":original},0,missing,violations,closed)
        return valid, {**missing, **violations}
    for raw,written in [("3克","3g"),("3.0g","3g"),("3.5 克","3.5g"),("3毫升","3mL")]:
        expect("等值 "+raw,review([{**base,"dose":raw}],[{**shown,"doseOrHandling":written}])==(True,{}))
    for label,patch in [
        ("加量",{"doseOrHandling":"99g"}),("减量",{"doseOrHandling":"1g"}),
        ("另一单位",{"doseOrHandling":"3mL"}),("空量",{"doseOrHandling":None}),
        ("指示伪装剂量",{"doseOrHandling":"3g或6g"}),("非文本量",{"doseOrHandling":3}),
        ("改变末位",{"doseOrHandling":"3.00000000000000000000001g"}),
        ("冲突双写",{"dose":"9g"}),("零值",{"doseOrHandling":"0g"}),
    ]:
        ok,issues = review([base],[{**shown,**patch}])
        expect(label,not ok and "prescribe.modifications.dose" in issues)
    for patch in ({"action":"调整"},{"action":"减"},{"actionType":"remove"},{"action":None}):
        ok,issues = review([base],[{**shown,**patch}])
        expect("动作漂移"+str(patch),not ok and "prescribe.modifications.action" in issues)
    expect("两边都缺量",not review([{**base,"dose":None}],[{**shown,"doseOrHandling":None}])[0])
    removed={**base,"actionType":"remove","dose":None}
    expect("去药无量",review([removed],[{**shown,"action":"减","doseOrHandling":None}])==(True,{}))
    expect("去药却带量",not review([removed],[{**shown,"action":"减"}])[0])
    expect("调整量相同",review([{**base,"actionType":"adjust"}],[{**shown,"action":"调整"}])==(True,{}))
    expect("调整量变化",not review([{**base,"actionType":"adjust"}],[{**shown,"action":"调整","doseOrHandling":"9g"}])[0])
    expect("原行两味各用一次",review([{**base,"herbName":"甲、乙"}],[shown,{**shown,"herbName":"乙"}])==(True,{}))
    for names in ("甲","甲、乙"):
        ok,issues=review([{**base,"herbName":names}],[shown,shown])
        expect("重复使用源行"+names,not ok and "prescribe.modifications.duplicate" in issues)
    second={**base,"trigger":"本例已见鼻痒","dose":"9g"}
    other={**shown,"trigger":second["trigger"],"doseOrHandling":"9g"}
    expect("同名不同条件倒序",review([base,second],[other,shown])==(True,{}))
    expect("同名换量",not review([base,second],[{**shown,"doseOrHandling":"9g"},{**other,"doseOrHandling":"3g"}])[0])
    expect("同名同症不同病机换量",not review(
        [{**base,"symptomPathogenesis":"甲因"},{**base,"symptomPathogenesis":"乙因","dose":"9g"}],
        [{**shown,"targetPathogenesis":"乙因"},{**shown,"targetPathogenesis":"甲因","doseOrHandling":"9g"}])[0])
    omitted={**shown,"dose":"3g"}
    del omitted["doseOrHandling"]
    expect("剂量写在非交付栏",not review([base],[omitted])[0])
    def supplement(part, amount, duplicate=False, replay=False):
        fields=["鼻塞","甲",amount,"理由","合成病机"]
        value=[dict(zip(g5.AUTHOR_FIELDS,fields))]
        draft={"part":part,"value":value,"id":"one","t":2,"digest":digest({"rows":value}),"replay":replay}
        receipt={"decision":True,"part":part,"digest":draft["digest"],"fields":[digest(fields)],"t":5}
        rows=[{**shown,"reason":"理由","targetPathogenesis":"合成病机"}]
        entries=[draft,receipt]
        if duplicate:
            entries.insert(1,{**draft,"id":"two","t":3})
        missing=Counter()
        proofs=g5.authored_additions({"鼻塞"},{"formula":{"modifications":rows}}, {}, entries, closed, missing)
        return proofs,missing
    for part in (g5.AUTHOR,g5.TOPUP):
        for amount in ("3克","3.0g","3g"):
            expect(part+" 逐行等量 "+amount,supplement(part,amount)==({0:("one",0)},{}))
        expect(part+" 数值不等",not supplement(part,"3.1g")[0])
        for fault in ("duplicate","replay"):
            proofs,missing=supplement(part,"3g",**{fault:True})
            expect(part+" "+fault,not proofs and missing.get("unmatched."+part)==1)
    def removal(note,origin=""):
        raw={"candidate":{"herbs":[{"name":"甲","dose":"3g"},{"name":"乙","dose":"3g"}],"notApplicable":origin}}
        final={"formula":{"candidates":[{"herbs":[{"name":"乙","role":"君","dose":"3g"}],"notApplicable":note}]}}
        issues=Counter()
        return g5.review_herbs(final,raw,issues,closed),issues
    head="按本例情况已去除："
    reason="药性方向与本例治法相反"
    valid=head+"甲（"+reason+"）"
    expect("保底原因",removal(valid)==(True,{}))
    expect("带接任君药",removal(valid+"，乙改作君药")== (True,{}))
    expect("君药接任指向已删除行",not removal(valid+"，甲改作君药")[0])
    expect("括号和分号",removal(head+"甲（不能与他药同煎；如需使用请医生另行开具（冲服或溶化））。")== (True,{}))
    expect("原用量取证",removal(head+"甲（写的用量3g明显超出常用范围，未列入本方；如需使用请医生另定用量）")== (True,{}))
    for text in ("甲（","甲（）","甲（  ）","甲（编造的理由）","甲（与丙属十八反）",
                 "甲（"+reason+"）多写内容","甲（"+reason+"）；甲（"+reason+"）",
                 "甲（写的用量5g明显超出常用范围，未列入本方；如需使用请医生另定用量）"):
        ok,issues=removal(head+text)
        expect("拒绝残缺或无源去药记录 "+text,not ok and issues.get("prescribe.herbs.removalInvalid"))
    expect("不借模型自写说明",not removal(valid,valid)[0])
    before={"herbs":[{"name":"甲"},{"name":"乙"},{"name":"丙"}]}
    for separator in ("；", "；"+head, "。"+head):
        after={"herbs":[{"name":"丙"}],"notApplicable":valid+separator+"乙（与本例病机对立）。附注"}
        expect("多味去药 "+separator,g5.recorded_removals(before,after,closed)==({"甲","乙"},False))


def precaution_overflow_tests():
    """验收侧独立反证。真实编译器重放见 test-rebuild-quality，真实采纳见 test-m04-delivery-continuity。"""
    from copy import deepcopy
    g5 = load(SCRIPT,"g5_precaution_overflow")
    version = "a"*64
    session = "d"*32
    normal = ["原始注意事项"+str(i)+"。" for i in range(6)]
    prohibited, dose, unbound = "可自行停药。","另服3克。","两次间隔2小时服用。"
    def inspect(fault="clean"):
        policy = g5.load_closed().Closed(REPO)
        policy.clinical_source_digest = lambda: version
        if fault=="policy":
            policy.src._decl["src/lib/m04-proposal-compiler.ts","PRECAUTION_DOSE_LIKE"]=""
        raw = deepcopy(RX)
        raw["nonPharma"]["tcmTreatments"]=[]
        kept = [0,2,3,4,5,6]
        reasons = [(1,"prohibited_instruction"),(7,"dose_like"),(8,"unbound_instruction")]
        lines = [normal[0],prohibited,*normal[1:],dose,unbound]
        if fault in ("tail","legacy","forge-safe"):
            lines = [*normal,prohibited if fault!="forge-safe" else "这是一条普通说明。"]
            kept = list(range(6))
            reasons = [(6,"prohibited_instruction")]
        if fault=="mixed":
            lines.append("这是一条普通说明。")
            reasons.append((9,"max_items"))
        raw["nonPharma"]["precautions"]=lines
        clean = deepcopy(raw)
        clean["nonPharma"]["precautions"]=normal
        drops = [{"index":i,"reason":reason,"digest":digest(lines[i])} for i,reason in reasons]
        source = {"initial":digest(raw),"normalized":digest(clean),"steps":[],"precautionDrops":deepcopy(drops)}
        groups = {field:{"kept":list(range(len(raw.get(field,[])))),"dropped":[]}
                  for field in ("modifications","patentAndWestern","tcmTreatments")}
        groups["precautions"]={"kept":kept,"dropped":drops}
        if fault in ("legacy","missing"): del source["precautionDrops"]
        elif fault=="order": source["precautionDrops"].reverse()
        elif fault=="index": source["precautionDrops"][0]["index"]=True
        elif fault=="digest": source["precautionDrops"][0]["digest"]=digest(dose)
        elif fault=="reason": source["precautionDrops"][0]["reason"]="dose_like"
        elif fault=="omit": source["precautionDrops"].pop()
        elif fault=="fake-engine":
            drops[0]["reason"]="unbound_instruction"
            source["precautionDrops"]=deepcopy(drops)
        elif fault=="fake-engine-index":
            drops[0]["index"]=0
            source["precautionDrops"]=deepcopy(drops)
        elif fault=="kept": groups["precautions"]["kept"]=[0,1,3,4,5,6]
        elif fault=="extra": groups["precautions"]["dropped"].append(drops[0])
        case = Case("overflow-"+fault)
        case.trace["west"].update(task=None,stream=False,model="deepseek-v4-flash",sections=[["并行分工·西医半",14]])
        for entry in case.trace.values():
            entry["processSession"]=session
        case.trace["rx"]["content"]=dumps(raw)
        case.receipts["west"]={"key":"x","run":1,"stage":"diagnose","part":"western","t":3,"digest":digest(WEST)}
        case.receipts["rx"]={"key":"x","run":1,"stage":"prescribe","part":"prescribe","t":4,"digest":digest(raw),
                             "processSession":session,"callIds":["rx"],"source":source}
        if fault=="unbound":
            del case.receipts["rx"]["processSession"]
        case.out["measurement"]={"pipeline":"v1" if fault=="v1" else "v2","processSession":session,
            "sourceDigest":"0"*64 if fault=="stale" else version,"pipelineDigest":"b"*64,"forceFresh":True,
            "traceRequests":[{"id":k,"stage":t["stage"]} for k,t in case.trace.items()]}
        shown=case.out["prescribe"]["structured"]["nonPharma"]
        shown["precautions"]=normal.copy()
        if fault=="reintroduced": shown["precautions"][-1]=prohibited
        elif fault=="lost-other": shown["precautions"].pop()
        elif fault=="reordered": shown["precautions"].reverse()
        def parse(requests):
            replies=[]
            for entry in requests:
                if entry["stage"]=="m04_repair":
                    assert "precautionDrops" not in entry
                    replies.append({"digest":digest(raw),"normalized":digest(clean),"rows":groups,"value":clean})
                elif entry["stage"] in ("diagnose","prescribe"):
                    value=json.loads(entry["content"])
                    part="prescribe" if entry["stage"]=="prescribe" else "western" if "westernDiagnosis" in value else "tcm"
                    reply={"part":part,"value":value,"digest":digest(value)}
                    if part=="western":
                        reply["reviewInput"]={"value":value,"digest":digest(value),"repairs":[],"relocated":[]}
                    if part=="prescribe":
                        reply["normalization"]=digest(clean)
                    replies.append(reply)
                else:
                    replies.append(None)
            return replies
        evidence=[]
        report=g5.audit(case.write().dir,parse=parse,closed=policy,evidence=evidence)["summary"]
        return report,evidence
    for fault in ("clean","tail","missing","legacy","mixed","order","index","digest","reason","omit","fake-engine",
                  "fake-engine-index","kept","extra","v1","policy","stale","unbound","reintroduced","lost-other",
                  "reordered","forge-safe"):
        report,evidence=inspect(fault)
        blocking=report["blocking"]
        if fault in ("clean","tail"):
            original_index=6 if fault=="clean" else 5
            valid=(not blocking and report["prescription_adoption"]["verified"]==1 and
                   len(report["m04_input_drops"])==(3 if fault=="clean" else 1) and
                   any(item.get("raw")=="nonPharma/precautions/"+str(original_index) and item.get("call")=="rx"
                       and item["path"]=="/nonPharma/precautions/5" for item in evidence))
        elif fault in ("legacy","mixed"):
            valid=blocking.get("missing.prescribe.clippedPrecautions")==1
        elif fault in ("fake-engine","policy","stale","unbound","reintroduced","lost-other","reordered","forge-safe"):
            valid=bool(blocking.get("missing.prescribe.unverifiedPrecautionFilter"))
        else:
            valid=bool(blocking.get("missing.unmatched.prescribe"))
        RESULTS.append(("超限注意事项 "+fault,valid,str(blocking)))

def duplicate_herb_tests(real=True):
    """同名药复核。先跑真编译器，再独立篡改单项证据。"""
    from copy import deepcopy
    from collections import Counter
    g5 = load(SCRIPT,"g5_duplicates")
    policy = g5.load_closed().Closed(REPO)
    def expect(label, ok):
        RESULTS.append(("M04 同名原行："+label, bool(ok), "unexpected duplicate herb verdict"))
    a = dict(name="茯苓",dose="6g",role="使",targetRef="FORMULA_STRUCTURE",structureRole="harmonize",function="首行文字")
    b = dict(name="白芍",dose="6g",role="君",targetRef="P1",function="中间文字")
    c = dict(name="茯苓",dose="6g",role="臣",targetRef="P1",function="末行文字")
    rows = [a,b,c]
    def normalized(row):
        return dict({"processing":None,"targetKind":"formula_structure" if row["targetRef"]=="FORMULA_STRUCTURE" else "pathogenesis_node",
                     "structureRole":None}, **row)
    def shown(row):
        return dict({"isToxic":False}, **normalized(row))
    final = [shown(c),shown(b)]
    expected = {"digest":digest(rows),"normalized":list(map(normalized,rows)),"winners":[2,1],
                "steps":[{"prior":0,"index":2,"slot":0,"kept":2}]}
    a2 = dict(a,role="臣",targetRef="P1",structureRole=None)
    swaps = [dict(c,dose="7g"),dict(c,processing="炒"),dict(c,isToxic=True),dict(c,decoctionRequirement="先煎")]
    if real:
        def req(content, pipeline="v2"):
            return dict(stage="m04_duplicate_herbs",pipeline=pipeline,content=content)
        checks = g5.parse_rows([req(rows),req(rows,"v1"),req([a2,b,c]),req([a,b,c,dict(c,targetRef="P2")]),
                                req([dict(a,name="生甘草"),dict(c,name="甘草")]),*[req([a,b,r]) for r in swaps]])
        expect("真实编译器逐行、原序与替换位置", checks[0] == expected)
        expect("真实编译器 v1 不出证明", checks[1] is None)
        expect("同角色保留第一行", (checks[2] or {}).get("winners")==[0,1])
        expect("真实冲突和别名不出证明", len(checks)==9 and all(x is None for x in checks[3:]))
        if checks[0] != expected:
            return
        expected = checks[0]
    else:
        policy.clinical_source_digest = lambda:"a"*64
    measurement = dict(pipeline="v2",sourceDigest=policy.clinical_source_digest())
    def prove(source=rows, destination=final, proof=None, info=measurement, wire=None, engine=policy, **changes):
        model={"candidate":{"herbs":source}}
        call={"id":"initial","part":"prescribe","content":dumps(model) if wire is None else wire,
              "finishReason":"stop","stage":"prescribe","status":200}
        call.update(changes)
        delivered={"formula":{"candidates":[{"herbs":destination}]}}
        prepared=deepcopy(expected if proof is None else proof)
        if source is not rows and proof is None:
            prepared.update(digest=digest(source),normalized=list(map(normalized,source)))
        origin={"candidate":"initial"}
        def parse(requests):
            assert requests==[dict(stage="m04_duplicate_herbs",content=source,pipeline="v2")]
            return [prepared]
        projected,ledger=g5.prove_duplicate_herbs(delivered,model,call,info,parse,engine,origin)
        if ledger is None:
            return False
        errors=Counter()
        return (g5.review_herbs(delivered,projected,errors,engine) and not errors
                and origin[("candidate","herbs",0,"function")]==("initial",("candidate","herbs",ledger["winners"][0],"function"))
                and [source[i] for i in ledger["winners"]]==projected["candidate"]["herbs"] and model["candidate"]["herbs"]==source)
    expect("完整原稿与 JS 重演及 Python 对账",prove())
    expect("缺省三项保持缺省",prove([dict(a,processing=None),b,c]))
    expect("同角色取首行",prove([a2,b,c],[shown(a2),shown(b)],dict(expected,digest=digest([a2,b,c]),
           normalized=list(map(normalized,[a2,b,c])),winners=[0,1],steps=[dict(prior=0,index=2,slot=0,kept=0)])))
    for i,row in enumerate(swaps+[dict(c,dose="6克"),dict(c,dose="6.0g"),dict(c,isToxic=0),
                                  dict(c,role="臣药"),dict(c,structureRole="guide"),dict(c,extra="新键")]):
        expect("原行不能归一后借证 "+str(i),not prove([a,b,row],[shown(row),shown(b)]))
    for field,value in [("dose","6克"),("name","白术"),("role","使"),("function",a["function"]),("processing","生"),
                        ("targetKind","formula_structure"),("structureRole","guide"),("targetRef","P2"),
                        ("isToxic",True),("isToxic",0),("decoctionRequirement","后下")]:
        expect("交付胜出行改动 "+field,not prove(destination=[dict(final[0],**{field:value}),final[1]]))
    expect("缺失毒性校验结果",not prove(destination=[normalized(c),final[1]]))
    expect("缺失交付炮制栏",not prove(destination=[{k:v for k,v in final[0].items() if k!="processing"},final[1]]))
    expect("未知列另带剂量",not prove(destination=[dict(final[0],剂量="7g"),final[1]]))
    expect("入参另带根药味",not prove(wire=dumps({"candidate":{"herbs":rows},"herbs":[b]})))
    lower=[c,b,a]
    expect("后行低角色保持前行",prove(lower,final,dict(expected,digest=digest(lower),normalized=list(map(normalized,lower)),
           winners=[0,1],steps=[dict(prior=0,index=2,slot=0,kept=0)])))
    expect("异序",not prove(destination=final[::-1]))
    expect("漏味",not prove(destination=final[:1]))
    expect("交付仍重复",not prove(destination=final+[shown(a)]))
    expect("错位原文",not prove(wire=dumps({"candidate":{"herbs":[c,b,a]}})))
    expect("同键重复",not prove(wire='{"candidate":{},'+dumps({"candidate":{"herbs":rows}})[1:]))
    expect("截断",not prove(finishReason="length"))
    expect("回放",not prove(replay=True))
    for info in ({},dict(measurement,pipeline="v1"),dict(measurement,sourceDigest="z"*64)):
        expect("无版本或版本不同",not prove(info=info))
    for field,value in [("digest","a"*64),("normalized",rows),("winners",[0,1]),("winners",[2,True]),
                        ("steps",[]),("steps",[dict(prior=False,index=2,slot=0,kept=2)]),("extra",None)]:
        expect("重演凭据篡改 "+field,not prove(proof=dict(expected,**{field:value})))
    conflict=[a,b,c,dict(c,targetRef="P2")]
    forged=dict(expected,digest=digest(conflict),normalized=list(map(normalized,conflict)),
                steps=expected["steps"]+[dict(prior=2,index=3,slot=0,kept=2)])
    expect("第三行要对当前胜出者比较",not prove(conflict,proof=forged))
    alias=[dict(a,name="生甘草"),b,dict(c,name="生甘草")]
    expect("别名即使原样也不覆盖",not prove(alias,[shown(alias[2]),shown(b)]))
    for declaration in ("mergeSameIdentityHerbRows","HERB_ROLE_RANK","gramsOf","normalizeHerbs","normalizeHerb",
                        "normalizeM04ProposalInput","normalizeM04DraftCandidate"):
        missing=g5.load_closed().Closed(REPO)
        missing.clinical_source_digest=lambda:measurement["sourceDigest"]
        missing.src._decl[("src/lib/m04-proposal-compiler.ts",declaration)]=""
        expect("缺代码钉 "+declaration,not prove(engine=missing))

    # 用真实重演的结果贯穿采纳校验、逐句原行和阻断汇总，其他阶段只解析合成 JSON。
    for fault in ("clean","missing-receipt","stale","no-stage","node-error","borrowed-function"):
        case=Case("duplicate-"+fault)
        source=deepcopy(RX)
        source["candidate"]["herbs"]=rows
        case.trace["rx"]["content"]=dumps(source)
        case.trace["west"].update(task=None,stream=False,model="deepseek-v4-flash",sections=[["并行分工·西医半",14]])
        session="d"*32
        for trace in case.trace.values():
            trace["processSession"]=session
        case.receipts["west"]={"key":"x","run":1,"stage":"diagnose","part":"western","t":3,"digest":digest(WEST)}
        if fault!="missing-receipt":
            case.receipts["rx"]={"key":"x","run":1,"stage":"prescribe","part":"prescribe","t":4,"digest":digest(source),
                                 "processSession":session,"callIds":["rx"]}
        case.out["measurement"]={**measurement,"processSession":session,"pipelineDigest":"b"*64,"forceFresh":True,
            "traceRequests":[{"id":k,"stage":t["stage"]} for k,t in case.trace.items()]}
        if fault=="stale":
            case.out["measurement"]["sourceDigest"]="0"*64
        herbs=deepcopy(final)
        if fault=="borrowed-function":
            herbs[0]["function"]=a["function"]
        case.out["prescribe"]["structured"]["formula"]["candidates"][0]["herbs"]=herbs
        def parse(requests):
            replies=[]
            for r in requests:
                if r["stage"]=="m04_duplicate_herbs":
                    if fault=="node-error":
                        raise subprocess.CalledProcessError(1,"node")
                    replies.append(None if fault=="no-stage" else expected)
                elif r["stage"] in ("diagnose","prescribe"):
                    value=json.loads(r["content"])
                    part="prescribe" if r["stage"]=="prescribe" else "western" if "westernDiagnosis" in value else "tcm"
                    reply={"part":part,"value":value,"digest":digest(value)}
                    if part=="western":
                        reply["reviewInput"]={"value":value,"digest":digest(value),"repairs":[],"relocated":[]}
                    replies.append(reply)
                else:
                    replies.append(None)
            return replies
        evidence=[]
        summary=g5.audit(case.write().dir,parse=parse,closed=policy,evidence=evidence)["summary"]
        ledger=summary.get("m04_duplicate_herbs",[])
        if fault=="clean":
            expect("整链仅由胜出行取证",not summary["blocking"] and len(ledger)==1 and ledger[0]["winners"]==[2,1]
                   and ledger[0]["steps"]==expected["steps"] and ledger[0]["rawRows"]==list(map(digest,rows))
                   and any(r.get("raw")=="candidate/herbs/2/function" and r["call"]=="rx" and
                           r["path"].endswith("/herbs/0/function") for r in evidence))
        else:
            expect("整链缺证保持歧义 "+fault,
                   not ledger and summary["blocking"].get("changed.prescribe.herbs.ambiguous")==1)

def main():
    precaution_overflow_tests()
    duplicate_herb_tests()
    ingress_tests()
    shadow_pipeline_tests()
    western_receipt_tests()
    adoption_tests()
    prescription_row_tests()
    os.makedirs(os.path.join(WORK, "bin"), exist_ok=True)
    with open(os.path.join(WORK, "stub.py"), "w") as f:
        f.write(STUB)
    node = os.path.join(WORK, "bin", "node")
    with open(node, "w") as f:
        f.write(f'#!/bin/sh\nexec "{sys.executable}" -I -B "{os.path.join(WORK, "stub.py")}"\n')
    os.chmod(node, 0o700)
    D = lambda c: c.out["diagnose"]["structured"]
    P = lambda c: c.out["prescribe"]["structured"]

    reminder = "补充影响辨证的病程、伴随表现及必要四诊"
    def collect(name):
        c = Case("ordinary-"+name)
        c.out.update(input={"chiefComplaint":"咳嗽","patient":{},"conversation":[]}, effectiveConversationRecorded=True,
                     redFlags={"status":200,"gate":"needs_information","redFlags":[]})
        c.out["diagnose"]["errors"] = []
        D(c)["overview"]["primarySyndromeResolution"] = "bounded"
        D(c)["management"]["mustCollect"].insert(0,reminder)
        return c
    check("bound ordinary collection only at position zero", collect("good"),0)
    for name, mutate in {
        "no-record":lambda c:c.out.pop("effectiveConversationRecorded"),
        "not-applicable":lambda c:c.out["input"].update(chiefComplaint="不同输入"),
        "status":lambda c:c.out["redFlags"].update(gate="ready"),
        "urgent":lambda c:c.out["redFlags"].update(gate="red_flag"),
        "flag":lambda c:c.out["redFlags"].update(redFlags=["红旗"]),
        "resolved":lambda c:D(c)["overview"].update(primarySyndromeResolution="resolved"),
        "reused":lambda c:c.out["diagnose"].update(reuse=True),
        "stale":lambda c:D(c)["management"]["mustCollect"].pop(),
        "moved":lambda c:D(c)["management"]["mustCollect"].reverse(),
        "duplicate":lambda c:D(c)["management"]["mustCollect"].append(reminder),
        "extended":lambda c:D(c)["management"]["mustCollect"].__setitem__(0,reminder+"，请急诊"),
    }.items():
        bad = collect(name)
        mutate(bad)
        check("reject ordinary collection "+name, bad,1)

    def emergency(name):
        c = collect("red-"+name)
        c.out["input"]["chiefComplaint"]="合成急症"
        c.out["redFlags"].update(gate="red_flag", redFlags=["合成风险"], formalAdoption="blocked",mode="limited_dose")
        D(c)["pathogenesis"]["uncertainties"].insert(0,{"item":"急危重风险尚未排除",
            "reason":"急危重风险未排除，请先完成急诊或转诊评估；以下辨证供医生参考。",
            "affects":"辨证与治法待急诊评估后再确认。"})
        plan = D(c)["management"]
        plan["mustCollect"][0]="完成急诊或转诊评估，排除急危重情况"
        plan["redFlagLoop"]="急危重风险未排除，请优先完成急诊或转诊评估；以下辨证与治法供医生参考。\n\n"+plan["redFlagLoop"]
        plan["followupSafetyNet"]="合成复诊提示。\n\n"+plan["followupSafetyNet"]
        return c
    check("red boundaries replayed", emergency("ok"),0)
    for name, mutate in {
        "source":lambda c:c.out["input"].update(chiefComplaint="咳嗽"),
        "no-record":lambda c:c.out.pop("effectiveConversationRecorded"),
        "different":lambda c:c.out["redFlags"].update(redFlags=["另一风险"]),
        "status":lambda c:c.out["redFlags"].update(gate="ready"),
        "permission":lambda c:c.out["redFlags"].update(formalAdoption="allowed"),
        "mode":lambda c:c.out["redFlags"].update(mode="non_dose"),
        "bounded":lambda c:D(c)["overview"].update(primarySyndromeResolution="resolved"),
        "affects":lambda c:D(c)["pathogenesis"]["uncertainties"][0].pop("affects"),
        "deleted":lambda c:D(c)["pathogenesis"]["uncertainties"].pop(),
        "truncated":lambda c:D(c)["management"].update(followupSafetyNet="合成复诊提示。"),
        "swapped":lambda c:D(c)["management"]["mustCollect"].reverse(),
        "ordinary":lambda c:D(c)["management"]["mustCollect"].__setitem__(0,reminder),
        "altered":lambda c:D(c)["management"].update(redFlagLoop="否认"+D(c)["management"]["redFlagLoop"]),
    }.items():
        bad = emergency(name)
        mutate(bad)
        check("reject red boundary "+name,bad,1)

    # 0. 登记项都能在源码里回查到。
    expected_projections = {
        ("westernDiagnosis","primary","supportingFacts"): ([("westernDiagnosis","primary","clinicalRationale")],1),
        ("pathogenesis","summary"): ([("pathogenesis","chain","pathogenesis"),("overview","overallPathogenesis")],None),
        ("modifications","targetPathogenesis"): ([("modifications","symptomPathogenesis")],None),
    }
    RESULTS.append(("closed registry verified against source", closed.receipt_templates() and bool(closed.timeline()) and closed.removal_note()
                    and closed.projections() == expected_projections and all(DROP.values()) and not [k for k, v in closed.status.items() if not v], ""))

    # 1. 忠实的一例：严格模式通过，各段没有未归因句。
    good = check("faithful case passes --strict", Case("good"), 0, absent=["unattributed.", "changed.", "missing."])
    RESULTS.append(("faithful case counts", bool(good) and good["sentence_in_raw"]["assess.followup"].get("not_in_raw", 0) == 0
                    and good["sentence_in_raw"]["diagnose.pathogenesis"]["in_raw"] >= 6 and good["field_same"]["prescribe.modifications"].get("accounted") == 1,
                    json.dumps(good and good["sentence_in_raw"], ensure_ascii=False)[:300]))

    # 关系栏只能整行命中同一份已选计划中的固定安全提示。任务开始前写下计划，不复用他例或后来的回执。
    def planned_case(name, local=True):
        c = Case("plan-" + name)
        row = P(c)["formula"]["patentAndWestern"][0]
        code = "LOCAL-INST-001" if local else "EVID-INST-012"
        row.update(evidenceId=code, evidenceFingerprint="sha256:"+"a"*64, type="中成药" if local else "西药",
                   evidence={"source":"["+code+"]", "evidenceLevel":"drug_label" if local else "instruction", "confidence":"中"},
                   relationship=("由医生根据病情选择中成药或汤剂，如需合用须由医生或药师审核，请勿自行合用。" if local else
                                 "是否与当前中药饮片方案联用或替代，须由医生结合完整用药史和治疗目标决定。"))
        draft = json.loads(c.trace["rx"]["content"])
        draft["patentAndWestern"][0].update(evidenceId=code, type=row["type"])
        c.trace["rx"]["content"] = dumps(draft)
        fields = [sha(dumps([row[k] for k in ("type","name","evidenceId","evidenceFingerprint","relationship")]))]
        c.receipts["plan"] = {"key":"x", "run":1, "stage":"prescribe", "part":"medicine_plan", "t":2,
                              "digest":sha(dumps(fields)), "fields":fields}
        return c, row, c.receipts["plan"]
    for local in [True, False]:
        c, _, _ = planned_case(str(local), local)
        ok = check("planned safety template "+str(local), c, 0, absent=["unattributed.", "changed.", "missing."])
        RESULTS.append(("planned safety template counted", bool(ok) and ok["sentence_in_raw"]["prescribe.formula"].get("template") == 1, ""))
    for fault in ["missing","late","ambiguous","source","id","type","name","digest","fingerprint","copy",
                  "trim","append","problem","rehashed","different-raw"]:
        c, row, plan = planned_case(fault)
        if fault == "missing": del c.receipts["plan"]
        if fault == "late": plan["t"] = 4
        if fault == "ambiguous": c.receipts["other"] = plan
        if fault == "source": row["evidence"]["source"] = "[LOCAL-INST-999]"
        if fault == "id": row["evidenceId"] = "LOCAL-INST-003"
        if fault == "type": row["type"] = "西药"
        if fault == "name": row["name"] += "甲"
        if fault == "digest": plan["digest"] = "0"*64
        if fault == "fingerprint": row["evidenceFingerprint"] = "sha256:"+"b"*64
        if fault == "copy": P(c)["formula"]["patentAndWestern"].append(dict(row))
        if fault == "trim": row["relationship"] = row["relationship"].split("，")[0]
        if fault == "append": row["relationship"] += "额外文字。"
        if fault == "problem": row["correspondingProblem"] = "规划回执无权证明这句话。"
        if fault == "different-raw":
            draft = json.loads(c.trace["rx"]["content"])
            draft["patentAndWestern"][0]["relationship"] = "有不同的原文。"
            c.trace["rx"]["content"] = dumps(draft)
        if fault == "rehashed":
            row["relationship"] = "伪造模板。"
            plan["fields"] = [sha(dumps([row[k] for k in ("type","name","evidenceId","evidenceFingerprint","relationship")]))]
            plan["digest"] = sha(dumps(plan["fields"]))
        check("no planning exemption "+fault, c, 1, blocking=["unattributed.prescribe.formula"])

    # 规划器与开方主稿是两次独立调用。西药对应问题必须逐字追到已采用的规划回包和同一说明书行。
    def planner_case(label):
        c,row,plan = planned_case("western-"+label,False)
        row.update(name="合成药名片",evidenceId="EVID-INST-102",correspondingProblem="本例已记录的对应问题")
        row["evidence"]["source"]="["+row["evidenceId"]+"]"
        main = json.loads(c.trace["rx"]["content"])
        main["patentAndWestern"][0]["evidenceId"] = row["evidenceId"]
        c.trace["rx"]["content"] = dumps(main)
        choice = {"genericName":"合成药名","correspondingProblem":row["correspondingProblem"]}
        raw = dumps({"westernMedicines":[{"genericName":"另一种药","correspondingProblem":"其他问题"}, choice]})
        c.trace["planner"] = {"key":"x","run":1,"t":1,"stage":"prescribe","status":200,"finishReason":"stop",
                               "sys":"你是门诊用药候选规划器，只输出JSON，不生成剂量、频次、疗程或处方。","content":raw}
        ident = [row[k] for k in ("type","name","evidenceId","evidenceFingerprint")]
        plan["fields"]=[sha(dumps([*ident,row["relationship"]]))]
        plan["digest"]=sha(dumps(plan["fields"]))
        plan["source"]=[{"index":1,"draft":sha(raw),
                         "binding":sha(dumps([sha(raw),1,choice["genericName"],choice["correspondingProblem"],*ident]))}]
        return c,row,plan,c.trace["planner"]
    c,row,plan,call = planner_case("ok")
    check("planner raw problem", c,0,where=("prescribe.formula","planner_raw",1))
    for fault in ["missing","wrong-key","other-stage","other-prompt","changed-body","not-finished","failed","replay",
                  "late","double","modified","different-fingerprint","index","bool","plan-missing","hash","rebound-name"]:
        c,row,plan,call = planner_case(fault)
        if fault == "missing": del c.trace["planner"]
        if fault == "wrong-key": call["key"]="unrelated"
        if fault == "other-stage": call["stage"]="diagnose"
        if fault == "other-prompt": call["sys"]="另一项任务"
        if fault == "changed-body": call["content"]+=" "
        if fault == "not-finished": call["finishReason"]="length"
        if fault == "failed": call["failed"]=True
        if fault == "replay": call["replay"]=True
        if fault == "late": call["t"]=3
        if fault == "double": c.trace["second"]=dict(call)
        if fault == "modified": row["correspondingProblem"]+="改"
        if fault == "different-fingerprint": row["evidenceFingerprint"]="sha256:"+"f"*64
        if fault == "index": plan["source"][0]["index"]=0
        if fault == "bool": plan["source"][0]["index"]=True
        if fault == "plan-missing": plan.pop("source")
        if fault == "hash": plan["source"][0]["binding"]="b"*64
        if fault == "rebound-name":
            row["name"]="完全不同"
            ident=[row[k] for k in ("type","name","evidenceId","evidenceFingerprint")]
            plan["fields"]=[sha(dumps([*ident,row["relationship"]]))]
            plan["digest"]=sha(dumps(plan["fields"]))
            plan["source"][0]["binding"]=sha(dumps([sha(call["content"]),1,"合成药名",row["correspondingProblem"],*ident]))
        check("refuse planner "+fault,c,1,blocking=["unattributed.prescribe.formula"],where=("prescribe.formula","planner_raw",0))

    # 失败的修复稿可以是合法 JSON。只按下发时记录的原始响应摘要判断采纳，禁止按时间或相似度猜稿。
    def retry_case(name, selected="rx"):
        c = Case(name)
        other = json.loads(c.trace["rx"]["content"])
        other["candidate"]["herbs"][1]["dose"] = "7g"
        c.trace["retry"] = {**c.trace["rx"], "t": 4, "content": dumps(other)}
        if selected:
            c.receipts["chosen"] = {"key":"x", "run":1, "stage":"prescribe", "part":"prescribe", "t":5,
                                    "digest":sha(c.trace[selected]["content"])}
        return c
    check("earlier raw selected, later repair rejected", retry_case("early"), 0)
    check("selected repair differs in dose", retry_case("late","retry"), 1, blocking=["changed.prescribe.herbs.dose"])
    c = retry_case("retry-accepted", "retry")
    c.out["prescribe"]["structured"]["formula"]["candidates"][0]["herbs"][1]["dose"] = "7g"
    check("adopted retry verified against delivered value", c, 0)
    c = retry_case("no-choice", None)
    c.trace["rx"], c.trace["retry"] = c.trace["retry"], c.trace["rx"]
    c.trace["rx"]["t"], c.trace["retry"]["t"] = 3, 4
    check("two drafts without choice, last happens to match", c, 1, blocking=["missing.ambiguous.prescribe"])
    c = retry_case("ambiguous-choice")
    c.receipts["another"] = {**c.receipts["chosen"],"digest":sha(c.trace["retry"]["content"])}
    check("multiple receipts cannot select a draft", c, 1, blocking=["missing.ambiguous.prescribe"])
    for key, delta in [("bad-digest", {"digest":"0"*64}), ("late-model", {"t":2}), ("partial", {"fields":["candidate"]})]:
        c = retry_case(key)
        c.receipts["chosen"].update(delta)
        check("invalid choice " + key, c, 1, blocking=["missing.unmatched.prescribe"])
    c = retry_case("unknown-source")
    del c.trace["rx"]
    check("chosen raw absent even with alternate draft", c, 1, blocking=["missing.unmatched.prescribe"])
    c = retry_case("duplicate-text", None)
    c.trace["retry"]["content"] = c.trace["rx"]["content"]
    check("identical retries cannot be attributed without a choice", c, 1, blocking=["missing.ambiguous.prescribe"])

    def supplemented(name):
        c = Case(name)
        c.out["input"] = {"symptoms":{"现病史":"咳嗽，鼻塞流涕。"}}
        source = ["鼻塞", "辛夷", "3g", "通鼻窍。", "风寒束表，鼻窍不利"]
        plan = {"rows":[dict(zip(["trigger","herbName","dose","reason","symptomPathogenesis"],source))]}
        c.trace["extra"] = {**c.trace["rx"], "t":4,
            "sys":"你是中医主治医师。证型、治法、方药已定，现在为这位患者写随证加减：", "content":dumps(plan)}
        c.receipts["extra"] = {"key":"x","run":1,"stage":"prescribe","part":"authored_modifications",
                               "t":5,"digest":sha(dumps(plan)),"fields":[digest(source)]}
        formula = c.out["prescribe"]["structured"]["formula"]
        formula["modificationReview"].update(submittedCount=3,retainedCount=2)
        formula["modifications"].append({"trigger":"本例已见鼻塞","herbName":"辛夷","action":"加","doseOrHandling":"3g",
                                         "reason":"通鼻窍。","targetPathogenesis":"风寒束表，鼻窍不利"})
        return c
    check("separately authored retained row with exact wire, source and dose", supplemented("verified-extra"), 0)
    def mechanism_case(label, mutation=None):
        c = Case("proposal-mechanism-"+label)
        raw = json.loads(c.trace["rx"]["content"])
        rows = raw["modifications"]
        main = rows[0]
        main["symptomPathogenesis"] = main.pop("targetPathogenesis")
        delivered = c.out["prescribe"]["structured"]["formula"]["modifications"][0]
        if mutation:
            mutation(main, rows[1], delivered)
        c.trace["rx"]["content"] = dumps(raw)
        return c
    check("M04 proposal projects the exact symptom mechanism of this row", mechanism_case("valid"), 0)
    def proposal_action(a,b,d):
        del a["action"]
        a["actionType"] = "add"
    check("M04 normalized action maps to the same herb row", mechanism_case("raw-action",proposal_action), 0)
    for label, mutation in [
        ("other-action", lambda a,b,d: a.update(actionType="remove")),
        ("ambiguous-row", lambda a,b,d: b.update(trigger=a["trigger"],herbName=a["herbName"])),
        ("other-reason", lambda a,b,d: a.update(reason="不是原来的理由。")),
        ("other-row", lambda a,b,d: b.update(symptomPathogenesis=a.pop("symptomPathogenesis"))),
        ("other-herb", lambda a,b,d: a.update(herbName="桔梗")),
        ("other-trigger", lambda a,b,d: a.update(trigger="本例已见头痛")),
        ("other-metric", lambda a,b,d: a.update(targetPathogenesis="不应忽略原有栏")),
        ("negation", lambda a,b,d: a.update(symptomPathogenesis="并非痰湿阻肺")),
        ("clipped", lambda a,b,d: a.update(symptomPathogenesis="痰湿阻肺。兼有气虚。")),
        ("injected-dose", lambda a,b,d: (a.update(symptomPathogenesis="痰湿阻肺6g"),d.update(targetPathogenesis="痰湿阻肺6g"))),
        ("too-long", lambda a,b,d: (a.update(symptomPathogenesis="痰湿阻肺"*11),d.update(targetPathogenesis="痰湿阻肺"*11))),
    ]:
        check("M04 must reject a borrowed mechanism "+label, mechanism_case(label, mutation),1,
              blocking=["unattributed.prescribe.formula"])
    def topped(name):
        c = supplemented("topup-"+name)
        c.trace["extra"]["sys"] = "你是中医主治医师。证型、治法、方药已定，现在为本例补写随证加减。"
        c.receipts["extra"]["part"] = "topup_modifications"
        return c
    check("second source: retained top-up with independently checked fields", topped("accepted"), 0)
    for build in (supplemented,topped):
        c=build("same-wire-twice")
        c.trace["other"]=dict(c.trace["extra"])
        check("identical extra calls cannot prove which wrote the row "+build.__name__,c,1,
              blocking=["missing.unmatched."+c.receipts["extra"]["part"],"changed.prescribe.modifications.added"])
        c=build("formatted-grams")
        extra=json.loads(c.trace["extra"]["content"])
        extra["rows"][0]["dose"]="3克"
        c.trace["extra"]["content"]=dumps(extra)
        c.receipts["extra"].update(digest=digest(extra),fields=[digest(list(extra["rows"][0].values()))])
        check("equivalent grams keep the exact raw origin "+build.__name__,c,0)
    for fault in ("other-source","standby","late","other-draft","edited","not-recorded","repeated","truncated"):
        c = topped(fault)
        if fault == "other-source": c.receipts["extra"]["part"] = "authored_modifications"
        if fault == "standby": c.trace["extra"]["sys"] = c.trace["extra"]["sys"].replace("为本例补写", "写备用的")
        if fault == "late": c.trace["extra"]["t"] += 2
        if fault == "other-draft": c.trace["extra"]["content"] = c.trace["extra"]["content"].replace("3g","6g")
        if fault == "edited": c.out["prescribe"]["structured"]["formula"]["modifications"][1]["doseOrHandling"] = "6g"
        if fault == "not-recorded": c.out["input"] = {"chiefComplaint":"咳嗽"}
        if fault == "repeated": c.receipts["duplicate"] = dict(c.receipts["extra"])
        if fault == "truncated": c.trace["extra"]["finishReason"] = "length"
        check("top-up cannot bypass "+fault,c,1,blocking=["changed.prescribe.modifications.added"])
    for key, value in dict(trigger="本例已见流涕",herbName="苍耳子",action="减",doseOrHandling="6g",
                           reason="止咳。",targetPathogenesis="肺气不宣").items():
        c = supplemented("change-"+key)
        c.out["prescribe"]["structured"]["formula"]["modifications"][1][key] = value
        check("reject changed authored "+key,c,1,blocking=["changed.prescribe.modifications.added"])
    for name in ["future","without-source","without-receipt","different-field","duplicate","truncated","wrong-task","unrecorded"]:
        c = supplemented("bad-extra-"+name)
        if name=="future": c.trace["extra"]["t"] = 6
        if name=="without-source": del c.trace["extra"]
        if name=="without-receipt": del c.receipts["extra"]
        if name=="different-field": c.receipts["extra"]["fields"] = ["0"*64]
        if name=="duplicate": c.receipts["extra"]["fields"] *= 2
        if name=="truncated": c.trace["extra"]["finishReason"]="length"
        if name=="wrong-task": c.trace["extra"]["sys"]="另一次核对"
        if name=="unrecorded": c.out["input"] = {"chiefComplaint":"咳嗽"}
        check("reject supplemental "+name,c,1,blocking=["changed.prescribe.modifications.added"])

    # 2. 逐句证据：换字段、截句、拼句、换行、短句都不算归因。
    def moved(c): D(c)["overview"]["tcmDiagnosticRationale"] = TCM["overview"]["tcmDiseaseRationale"]
    check("sentence moved to another field", variant("moved", moved), 1, blocking=["unattributed.diagnose.overview"], where=("diagnose.overview", "moved", 1))
    def cut(c): D(c)["overview"]["tcmDiagnosticRationale"] = "恶寒无汗，痰白清稀，故为风寒袭肺；宜使用寒凉。"
    check("negation cut out of a sentence", variant("cut", cut), 1, blocking=["unattributed.diagnose.overview"], where=("diagnose.overview", "partial", 1))
    def spliced(c): P(c)["nonPharma"]["precautions"] = ["服药后避风忌食生冷油腻。"]
    check("two raw lines spliced into one", variant("spliced", spliced), 1, where=("prescribe.nonPharma", "not_in_raw", 1))
    def short(c): P(c)["nonPharma"]["diet"] += "勿饮酒。"
    check("short server-added clause (<6 汉字)", variant("short", short), 1, where=("prescribe.nonPharma", "not_in_raw", 1))
    def swapped(c):
        herbs = P(c)["formula"]["candidates"][0]["herbs"]
        herbs[0]["function"], herbs[1]["function"] = herbs[1]["function"], herbs[0]["function"]
    check("herb functions swapped between rows", variant("swapped", swapped), 1, where=("prescribe.formula", "moved", 2))
    def alternate_case(name):
        case = Case(name)
        raw = json.loads(case.trace["rx"]["content"])
        first = raw.pop("candidate")
        other = json.loads(dumps(first))
        other.update(name="备选方", formulaAnalysis="仅属于第二方的原文。")
        other["herbs"][0].update(function="仅属于第二方的药味说明")
        raw["formula"] = {"candidates": [first, other]}
        case.trace["rx"]["content"] = dumps(raw)
        P(case)["formula"]["candidates"].append(other)
        return case
    check("alternate candidates retain their own wording", alternate_case("alternate"), 0)
    for kind in ("formulaAnalysis", "function"):
        c = alternate_case("borrow-" + kind)
        first, other = P(c)["formula"]["candidates"]
        if kind == "formulaAnalysis":
            first[kind] = other[kind]
        else:
            first["herbs"][0][kind] = other["herbs"][0][kind]
        check("cannot borrow alternate " + kind, c, 1, where=("prescribe.formula", "moved", 1))
    def crossrow(c):
        rows = D(c)["overview"]["tcmDifferentials"]
        rows[0]["distinguishingPoints"] = rows[1]["distinguishingPoints"]
    check("differential row mixes two raw rows", variant("crossrow", crossrow), 1, where=("diagnose.overview", "moved", 1))
    def medicines(c):
        rows = P(c)["formula"]["patentAndWestern"]
        rows[0]["correspondingProblem"], rows[1]["correspondingProblem"] = rows[1]["correspondingProblem"], rows[0]["correspondingProblem"]
    check("medicine rows align by evidenceId", variant("medicines", medicines), 1, where=("prescribe.formula", "moved", 2))
    def facts2(c): D(c)["westernDiagnosis"]["primary"]["supportingFacts"] *= 2
    check("projection only when its condition holds", variant("facts2", facts2), 1, where=("diagnose.westernDiagnosis", "not_in_raw", 2))
    def projected_case(tag, rationale, shown):
        c = Case("support-" + tag)
        raw = json.loads(c.trace["west"]["content"])
        raw["westernDiagnosis"]["primary"]["clinicalRationale"] = rationale
        c.trace["west"]["content"] = dumps(raw)
        D(c)["westernDiagnosis"]["primary"].update(clinicalRationale=rationale, supportingFacts=[shown])
        return c
    a, b = "第一条依据", "另需复核第二条"
    check("western basis preserves all clauses", projected_case("whole",a+"；"+b,a+"；"+b), 0)
    check("western basis removes adjacent repetition", projected_case("repeat",a+"；"+a+"；"+b,a+"；"+b), 0)
    for tag, shown in [("removed",a), ("changed-order",b+"；"+a), ("inserted",a+"；"+a+"；"+b)]:
        check("western projection rejects " + tag, projected_case(tag,a+"；"+b,shown), 1,
              blocking=["unattributed.diagnose.westernDiagnosis"])
    def summary(c): D(c)["pathogenesis"]["summary"] = "风寒束表；痰热内蕴"
    check("summary clause not from the chain", variant("summary", summary), 1, where=("diagnose.pathogenesis", "not_in_raw", 1))

    # 3. 结论：改、删、凭空添都阻断。
    def syndrome(c): D(c)["overview"]["primarySyndrome"] = "风热犯肺证"
    check("syndrome changed", variant("syndrome", syndrome), 1, blocking=["changed.diagnose.syndrome"])
    def dropped(c): del D(c)["therapy"]["overallMethod"]
    check("method removed", variant("dropped", dropped), 1, blocking=["changed.diagnose.method"])
    def invented(c):
        c.trace["west"]["content"] = dumps({**WEST, "westernDiagnosis": {**WEST["westernDiagnosis"], "primary": {"clinicalRationale": WEST["westernDiagnosis"]["primary"]["clinicalRationale"]}}})
    check("western name added by server", variant("invented", invented), 1, blocking=["changed.diagnose.western"])
    def failed(c): c.out["diagnose"]["status"] = 500
    check("failed stage is not a delivery", variant("failed", failed), 1, blocking=["missing.diagnose.delivery"])

    # 4. 辨证定向修订。
    patch = {"overview": {"tcmDiagnosticRationale": "恶寒无汗，脉浮紧，故为风寒袭肺。"}, "therapy": {"overallMethod": "清热化痰"}}
    def scoped(c, fields=("overview.tcmDiagnosticRationale",), body=patch, deliver=True, finish="stop"):
        # 与实际捕获一致，用整数时钟保留同样的先后次序。
        c.trace["tcm"]["t"] = 10
        c.trace["fix"] = {"key": "x", "run": 1, "status": 200, "finishReason": finish, "t": 15, "stage": "diagnose",
                          "sys": "你是中医CDSS辨病辨证结果的修订器。", "content": dumps(body)}
        if finish is None:
            del c.trace["fix"]["finishReason"]
        c.receipts["tcm"] = {"key": "x", "run": 1, "t": 18, "stage": "diagnose", "part": "tcm", "digest": digest(TCM),
                             "fields": list(fields), "source": sha(dumps(body))}
        if deliver:
            D(c)["overview"]["tcmDiagnosticRationale"] = body["overview"]["tcmDiagnosticRationale"]
    c = variant("scoped", scoped)
    evidence = os.path.join(c.dir,"origins.jsonl")
    check("scoped revision adopted", c, 0, "--evidence", evidence)
    with open(evidence) as f:
        found = {(r["path"],r.get("call"),r.get("raw")) for r in map(json.loads,f) if r["stage"]=="diagnose"}
    expected = {("/overview/tcmDiagnosticRationale","fix","overview/tcmDiagnosticRationale"),
                ("/overview/tcmDiseaseRationale","tcm","overview/tcmDiseaseRationale")}
    RESULTS.append(("M03: revised and untouched sentences cite different calls", expected <= found, str(expected-found)))
    # 相同回包再次出现，不能由最后写入的文件覆盖已经被采纳的修订原文。
    for name, start in [("before-base", 5), ("after-choice", 22)]:
        c = variant("scoped-extra-" + name, scoped)
        c.trace["zz"] = {**c.trace["fix"], "t": start}
        ledger = os.path.join(c.dir, "origins.jsonl")
        check("M03: same digest outside decision window " + name, c, 0, "--evidence", ledger)
        with open(ledger) as f:
            cited = {r.get("call") for r in map(json.loads,f) if r["path"] == "/overview/tcmDiagnosticRationale"}
        RESULTS.append(("M03: still cites original patch " + name, cited == {"fix"}, str(cited)))
    c = variant("scoped-two-sources", scoped)
    c.trace["zz"] = {**c.trace["fix"], "t": 16}
    check("M03: two indistinguishable patch calls", c, 1, blocking=["missing.unmatched.scoped.tcm"])
    for number, wrong in enumerate((None, [], ["overview.tcmDiagnosticRationale"]*2)):
        c = Case("scoped-invalid-" + str(number))
        scoped(c, deliver=False)
        if wrong is None:
            del c.receipts["tcm"]["fields"]
        else:
            c.receipts["tcm"]["fields"] = wrong
        check("M03: patch source without unique fields " + str(wrong), c, 1, blocking=["missing.unmatched.scoped.tcm"])
    def limited_review(c, fault=None):
        scoped(c)
        c.out["measurement"] = {"pipeline": "v1" if fault == "v1" else "v2"}
        def full(items):
            return {**TCM, "pathogenesis":{**TCM["pathogenesis"], "symptomClusters":[{"symptoms":items}]}}
        symptoms = list("甲乙丙丁戊己庚辛壬")
        accepted = full(symptoms[:8])
        c.trace["tcm"]["content"] = dumps(full(symptoms))
        if fault == "reversed":
            accepted = full(symptoms[:8][::-1])
        if fault == "injected":
            c.trace["tcm"].update(content=dumps(TCM),reviewInput={"value":accepted,"digest":digest(accepted)})
        if fault == "duplicate":
            c.trace["other"] = {**c.trace["tcm"], "content":dumps(full(symptoms[:8]+["癸"]))}
        if fault == "late":
            c.trace["tcm"]["t"] = 25
        if fault == "prepatch":
            c.trace["tcm"]["t"] = 16
        if fault == "incomplete":
            c.trace["tcm"]["finishReason"] = "tool_calls"
        c.receipts["tcm"]["digest"] = digest(accepted)
    check("scoped: verified schema prefix", variant("prefix", limited_review), 0)
    for fault in ("reversed", "injected", "duplicate", "late", "prepatch", "incomplete", "v1"):
        check("scoped: prefix " + fault, variant("prefix-" + fault,lambda c: limited_review(c,fault)), 1,
              blocking=["missing.unmatched.scoped.tcm" if fault == "prepatch" else "missing.unmatched.tcm"])
    def forged(c):
        scoped(c)
        c.trace.pop("fix")
        c.receipts["tcm"]["merged"] = D(c)
    check("scoped: forged precomputed result without a patch", variant("scoped-fake",forged), 1, blocking=["missing.unmatched.scoped.tcm"])
    check("scoped: non-target text delivered", variant("scoped-leak", lambda c: (scoped(c), D(c)["therapy"].update(overallMethod="清热化痰"))), 1,
          blocking=["changed.diagnose.method", "unattributed.diagnose.therapy"])
    check("scoped: receipt claims but base delivered", variant("scoped-undelivered", lambda c: scoped(c, deliver=False)), 1,
          blocking=["unattributed.diagnose.overview"])
    check("scoped: merge touched fields outside targets", variant("scoped-outside", lambda c: scoped(c, body={**patch, "__leak": {"therapy": {"overallMethod": "清热化痰"}}})), 1,
          blocking=["missing.unmatched.scoped.tcm"])
    check("scoped: nothing changed", variant("scoped-same", lambda c: scoped(c, body={"overview": {"tcmDiagnosticRationale": TCM["overview"]["tcmDiagnosticRationale"]}}, deliver=False)), 1,
          blocking=["missing.unmatched.scoped.tcm"])
    check("scoped: unknown field", variant("scoped-unknown", lambda c: scoped(c, fields=("overview.nonexistent",), deliver=False)), 1,
          blocking=["missing.unmatched.scoped.tcm"])
    check("scoped: patch call without finishReason", variant("scoped-nofinish", lambda c: scoped(c, finish=None)), 1, blocking=["missing.unmatched.scoped.tcm"])
    def two_drafts(c): c.trace["tcm2"] = {**c.trace["tcm"], "t": 1.2, "content": dumps({**TCM, "therapy": {"overallMethod": "清热化痰"}})}
    check("two drafts without a receipt", variant("ambiguous", two_drafts), 1, blocking=["missing.ambiguous.tcm"])

    # 5. 开方修订。
    revision = {"formulaAnalysis": "本方以麻黄为君，宣肺散寒；苦杏仁为臣；甘草为使。", "precautions": ["服药后避风保暖。", "忌食生冷油腻。"], "dropModificationIndexes": [1]}
    def revise(c, fields, reply=revision):
        c.trace["rev"] = {"key": "x", "run": 1, "status": 200, "finishReason": "stop", "t": 4, "stage": "prescribe",
                          "sys": "你在修一份中药候选处方里自相矛盾的几处文字。只返回 JSON。", "content": dumps(reply)}
        c.receipts["rev"] = {"key": "x", "run": 1, "t": 5, "stage": "prescribe", "part": "revision", "digest": digest(reply), "fields": list(fields)}
    def revised_analysis(c):
        revise(c, ["formulaAnalysis"]); P(c)["formula"]["candidates"][0]["formulaAnalysis"] = revision["formulaAnalysis"]
    check("M04 revision: analysis adopted and delivered", variant("rev-analysis", revised_analysis), 0)
    check("M04 revision: adopted but old analysis delivered", variant("rev-old", lambda c: revise(c, ["formulaAnalysis"])), 1, blocking=["unattributed.prescribe.formula"])
    def unadopted(c):
        revise(c, ["formulaAnalysis"]); P(c)["formula"]["candidates"][0]["formulaAnalysis"] = revision["formulaAnalysis"]
        P(c)["nonPharma"]["precautions"][0] = revision["precautions"][0]
    check("M04 revision: non-adopted field delivered", variant("rev-unadopted", unadopted), 1, blocking=["unattributed.prescribe.nonPharma"])
    def drop_row(c, count=1):
        revise(c, ["modifications"])
        P(c)["formula"]["modificationReview"]["droppedReasons"] = [{"code": "conflicts_with_precaution", "message": DROP["conflicts_with_precaution"], "count": count}]
    check("M04 revision: dropped row recorded in the ledger", variant("rev-drop", drop_row), 0)
    check("M04 revision: drop adopted but not in ledger", variant("rev-drop-unrecorded", lambda c: revise(c, ["modifications"])), 1, blocking=["missing.prescribe.deletionLedger"])
    def drop_claim(c): P(c)["formula"]["modificationReview"]["droppedReasons"][0].update(code="conflicts_with_precaution", message=DROP["conflicts_with_precaution"])
    check("ledger blames a revision that was never adopted", variant("rev-drop-claim", drop_claim), 1, blocking=["missing.prescribe.deletionLedger"])
    check("M04 revision: drop without indexes", variant("rev-drop-noindex", lambda c: revise(c, ["modifications"], {"formulaAnalysis": "x"})), 1,
          blocking=["missing.unmatched.revision.modifications"])
    check("M04 revision: field outside the closed three", variant("rev-fields", lambda c: revise(c, ["herbs"])), 1, blocking=["missing.invalid.revision.fields"])

    # 6. 删除台账与去药记录。
    def ledger(c, **change): P(c)["formula"]["modificationReview"]["droppedReasons"][0].update(change)
    check("ledger: reason code outside the closed set", variant("ledger-code", lambda c: ledger(c, code="duplicate", message="同味重复")), 1, blocking=["missing.prescribe.deletionLedger"])
    check("ledger: message is not the registered sentence", variant("ledger-message", lambda c: ledger(c, message="随手写的原因")), 1, blocking=["missing.prescribe.deletionLedger"])
    selection_reasons = {
        "fit_selection": "复核加减条件与本次病情的对应关系后未保留",
        "author_selection": "补写随证加减时未沿用原条目",
        "topup_selection": "补充加减条件时原条目未通过复核",
        "finding_selection": "加减条件未通过本次病历表现核对",
        "population_selection": "加味与本例人群或状态冲突",
        "pair_selection": "加味与处方或其他加味存在配伍冲突",
        "adjustment_selection": "调整后的剂量未通过范围核对",
    }
    for code, message in selection_reasons.items():
        check("ledger: registered " + code, variant(code, lambda c: ledger(c, code=code, message=message)), 0)
        check("ledger: altered " + code, variant(code + "-altered", lambda c: ledger(c, code=code, message=message + "。")),
              1, blocking=["missing.prescribe.deletionLedger"])
    def vanished(c): P(c)["formula"].update(modifications=[], modificationReview={"submittedCount": 1, "retainedCount": 0, "droppedCount": 1, "droppedReasons": P(c)["formula"]["modificationReview"]["droppedReasons"]})
    check("ledger: a vanished raw row has no reason", variant("ledger-vanished", vanished), 1, blocking=["missing.prescribe.deletionLedger"])
    def added_row(c):
        P(c)["formula"]["modifications"].append({"trigger": "本例已见纳差", "action": "加", "herbName": "山楂", "reason": "消食。", "targetPathogenesis": "食滞"})
        P(c)["formula"]["modificationReview"].update(submittedCount=3, retainedCount=2)
    check("modification row the model never wrote", variant("ledger-added", added_row), 1, blocking=["changed.prescribe.modifications.added", "unattributed.prescribe.formula"])
    for label,changes in [("dose",{"doseOrHandling":"99g"}),("action",{"action":"调整"})]:
        c=Case("modified-"+label)
        P(c)["formula"]["modifications"][0].update(changes)
        check("main row "+label+" changed without model proof",c,1,blocking=["changed.prescribe.modifications."+label])
    c=Case("paid-twice")
    formula=P(c)["formula"]
    formula["modifications"].append(dict(formula["modifications"][0]))
    formula["modificationReview"].update(submittedCount=3, retainedCount=2)
    check("balanced ledger cannot reuse the same main row twice",c,1,blocking=["changed.prescribe.modifications.duplicate"])
    def removed(c, note=None):
        cand = P(c)["formula"]["candidates"][0]
        cand["herbs"] = cand["herbs"][:2]
        cand["formulaAnalysis"] = "本方以麻黄宣肺散寒为君；苦杏仁降气止咳为臣。"
        if note:
            cand["notApplicable"] = note
    def paired_removal(c):
        removed(c, "按本例情况已去除：甘草（与海藻属十八反）。")
        peer={"name":"海藻","dose":"3g","role":"佐","function":"合成作用"}
        raw=json.loads(c.trace["rx"]["content"])
        raw["candidate"]["herbs"].append(peer)
        c.trace["rx"]["content"]=dumps(raw)
        P(c)["formula"]["candidates"][0]["herbs"].append(peer)
    check("herb removed with a removal record", variant("herb-recorded", paired_removal), 0)
    check("partial removal record has no authority",
          variant("herb-open",lambda c:removed(c,"按本例情况已去除：甘草（")),1,
          blocking=["changed.prescribe.herbs.removalInvalid","changed.prescribe.herbs.removalUnrecorded"])
    check("herb removed without a record", variant("herb-unrecorded", removed), 1, blocking=["changed.prescribe.herbs.removalUnrecorded"])
    def herb_added(c): P(c)["formula"]["candidates"][0]["herbs"].append({"name": "桔梗", "dose": "6g", "role": "佐", "function": "宣肺利咽"})
    check("herb the model never wrote", variant("herb-added", herb_added), 1, blocking=["changed.prescribe.herbs.added", "unattributed.prescribe.formula"])
    def still_there(c): P(c)["formula"]["candidates"][0]["notApplicable"] = "按本例情况已去除：甘草（与本例病机对立）。"
    check("removal recorded but herb still present", variant("herb-still", still_there), 1, blocking=["changed.prescribe.herbs.recordedStillPresent"])
    notice = "方中苦杏仁在药典中标注有小毒，须按医生开的剂量和煎法服用，不可自行加量或久服；如出现口唇或手足发麻、心慌、恶心呕吐，请停药并就医。"
    def append_warning(c, text=notice, mode="full_dose"):
        c.out["redFlags"] = {"mode": mode}
        P(c)["nonPharma"]["precautions"].append(text)
    check("M04: exact additional safety template is distinct from model text",
          variant("toxic", append_warning), 0, where=("prescribe.nonPharma", "template", 2))
    def wrapped_precautions(c, envelope):
        raw = json.loads(c.trace["rx"]["content"])
        raw["candidate"]["nonPharma"] = raw.pop("nonPharma")
        if envelope == "null":
            raw["nonPharma"] = None
        if envelope == "empty":
            raw["nonPharma"] = {}
        if envelope == "shadow":
            raw["nonPharma"] = {"precautions": ["另一项注意事项。"]}
        if envelope == "unrelated":
            raw["candidate"]["other"] = raw["candidate"].pop("nonPharma")
        c.trace["rx"]["content"] = dumps(raw)
    for label in ("nested", "null"):
        c = Case("notice-"+label)
        wrapped_precautions(c, label)
        append_warning(c)
        check("M04: unambiguous nested nonPharma "+label, c, 0, where=("prescribe.nonPharma","template",2))
        c = Case("notice-"+label+"-changed")
        wrapped_precautions(c, label)
        append_warning(c, notice.replace("有小毒","有毒"))
        check("M04: wrong toxicity even with nested source "+label, c, 1, blocking=["unattributed.prescribe.nonPharma"])
    for label in ("empty", "shadow", "unrelated"):
        c = Case("notice-"+label)
        wrapped_precautions(c, label)
        check("M04: no borrowing a discarded candidate field "+label, c, 1, blocking=["unattributed.prescribe.nonPharma"])
    def nested_proposal(c):
        raw = json.loads(c.trace["rx"]["content"])
        for name in ("nonPharma", "modifications", "patentAndWestern"):
            raw["candidate"][name] = raw.pop(name)
        c.trace["rx"]["content"] = dumps(raw)
    for name in ("modifications", "patentAndWestern"):
        c = variant("shadow-"+name, nested_proposal)
        c.trace["rx"]["content"] = dumps({**json.loads(c.trace["rx"]["content"]), name: []})
        check("M04: an empty top-level array overrides "+name, c, 1, blocking=["unattributed.prescribe.formula"])
    for revised in (False, True):
        c = variant("nested-all-"+str(revised), nested_proposal)
        if revised:
            revise(c, ["precautions", "formulaAnalysis"])
            P(c)["nonPharma"]["precautions"] = revision["precautions"]
            P(c)["formula"]["candidates"][0]["formulaAnalysis"] = revision["formulaAnalysis"]
        evidence = os.path.join(c.dir, "origins.jsonl")
        check("M04: all three nested fields, revision="+str(revised), c, 0, "--evidence", evidence)
        with open(evidence) as f:
            found = {(r["path"],r.get("call"),r.get("raw")) for r in map(json.loads,f) if r["stage"]=="prescribe"}
        expected = {("/nonPharma/diet", "rx", "candidate/nonPharma/diet"),
                    ("/formula/modifications/0/reason", "rx", "candidate/modifications/0/reason"),
                    ("/formula/patentAndWestern/0/correspondingProblem", "rx", "candidate/patentAndWestern/0/correspondingProblem"),
                    ("/nonPharma/precautions/0", "rev" if revised else "rx", "precautions/0" if revised else "candidate/nonPharma/precautions/0"),
                    ("/formula/candidates/0/formulaAnalysis", "rev" if revised else "rx", "formulaAnalysis" if revised else "candidate/formulaAnalysis")}
        RESULTS.append(("M04: original trace pointers, revision="+str(revised), expected <= found, str(expected-found)))
    c = variant("nested-old", nested_proposal)
    revise(c, ["precautions"])
    check("M04: nested original cannot override an adopted precautions revision", c, 1, blocking=["unattributed.prescribe.nonPharma"])
    for i, (advice, expected) in enumerate([
        ("如出现胸闷、心悸等新症状应及时复诊。", 0),
        ("方中苦杏仁应遵医嘱服用。", 0),
        ("苦杏仁不可自行加量。", 1),
        ("杏仁不宜久服。", 1),
        ("燀苦杏仁有小毒。", 1),
    ]):
        c = Case("notice-context-"+str(i))
        raw = json.loads(c.trace["rx"]["content"])
        raw["nonPharma"]["precautions"].append(advice)
        c.trace["rx"]["content"] = dumps(raw)
        P(c)["nonPharma"]["precautions"].append(advice)
        append_warning(c)
        check("M04: a previous warning must name the same herb "+str(i), c, expected,
              blocking=["unattributed.prescribe.nonPharma"] if expected else [])
    for key, text in [("wrong-grade", notice.replace("有小毒","有毒")),
                      ("wrong-name", notice.replace("苦杏仁","吴茱萸")),
                      ("wrong-source", notice.replace("苦杏仁","麻黄")),
                      ("half", notice.split("；")[1]), ("clipped", notice.replace("不可","可以"))]:
        check("M04: no template credit for " + key, variant("toxic-" + key, lambda c: append_warning(c, text)),
              1, blocking=["unattributed.prescribe.nonPharma"])
    for mode in ["non_dose_only", "blocked", None]:
        check("M04: dose warning conflicts with mode " + str(mode),
              variant("warning-mode-" + str(mode), lambda c: append_warning(c, mode=mode)), 1,
              blocking=["unattributed.prescribe.nonPharma"])
    def substitute_warning(c):
        append_warning(c)
        P(c)["nonPharma"]["precautions"].pop(0)
    check("M04: no template credit if model line was replaced",
          variant("warning-substitution", substitute_warning), 1, blocking=["unattributed.prescribe.nonPharma"])
    def split_preparation(c, **edits):
        raw = json.loads(c.trace["rx"]["content"])
        raw["candidate"]["herbs"][1]["name"] = "燀苦杏仁"
        c.trace["rx"]["content"] = dumps(raw)
        P(c)["formula"]["candidates"][0]["herbs"][1].update({"processing":"燀", **edits})
    def keep_preparation(c,**edits):
        raw = json.loads(c.trace["rx"]["content"])
        raw["candidate"]["herbs"][1]["name"] = "土炒白术"
        c.trace["rx"]["content"] = dumps(raw)
        P(c)["formula"]["candidates"][0]["herbs"][1].update({"name":"土炒白术","processing":"土炒",**edits})
    check("M04: unchanged written preparation",variant("prefix",keep_preparation),0)
    for kind, edits in [("short",dict(processing="炒")),("dose",dict(dose="8g")),("role",dict(role="君")),
                        ("function",dict(function="不得借证")),("replaced",dict(name="炒山药",processing="炒"))]:
        check("M04: reject written preparation drift "+kind,variant("prefix-"+kind,
              lambda c: keep_preparation(c,**edits)),1)
    split = check("M04: catalog-backed preparation column", variant("prep",split_preparation), 0)
    RESULTS.append(("M04: split remains a reported field difference",bool(split)
                    and split["field_same"]["prescribe.herbs"].get("changed")==1
                    and split["field_same"]["prescribe.herbs"].get("accounted")==1,""))
    for kind, edits in [("missing",dict(processing=None)), ("wrong",dict(processing="炒")), ("dose",dict(dose="8g")),
                        ("function",dict(function="宣肺散寒")), ("role",dict(role="君")), ("substitute",dict(name="桃仁"))]:
        check("M04: refuse non-reversible split "+kind, variant("prep-"+kind,lambda c: split_preparation(c,**edits)),1,
              blocking=["changed.prescribe.herbs.added","changed.prescribe.herbs.removalUnrecorded"])
    for k,v in [("dose","8g"),("processing","炒")]:
        check("M04: silent column change "+k, variant("herb-"+k,lambda c:P(c)["formula"]["candidates"][0]["herbs"][1].update({k:v})),1,
              blocking=["changed.prescribe.herbs."+k])
    def duplicate(c):
        herbs = P(c)["formula"]["candidates"][0]["herbs"]
        herbs.append(dict(herbs[1]))
    check("M04: duplicate ingredient", variant("herb-double",duplicate),1,blocking=["changed.prescribe.herbs.duplicate"])
    def split_short(c, written="生甘草", **edits):
        raw = json.loads(c.trace["rx"]["content"])
        raw["candidate"]["herbs"][2]["name"] = written
        c.trace["rx"]["content"] = dumps(raw)
        P(c)["formula"]["candidates"][0]["herbs"][2].update({"processing":"生品", **edits})
    short = check("M04: reversible short prefix",variant("short",split_short),0)
    RESULTS.append(("M04: short prefix remains a visible change",bool(short)
                    and short["field_same"]["prescribe.herbs"].get("changed")==1
                    and short["field_same"]["prescribe.herbs"].get("accounted")==1,""))
    for bad in [dict(dose="4g"), dict(processing="生"),dict(name="黄芪"),dict(written="盐甘草"),
                dict(role="君"),dict(written="生品甘草"),dict(function="原句以外的作用")]:
        key = next(iter(bad))
        check("M04: reject short prefix edit "+key,variant("short-"+key,lambda c:split_short(c,**bad)),1,
              blocking=["changed.prescribe.herbs.added","changed.prescribe.herbs.removalUnrecorded"])
    entries = closed.identity_catalog()
    short_names = [(name,e) for name,e in entries.items() if e.get("autoResolvable") is True
                   and len(e.get("preparation") or "")==2 and e.get("canonicalName")
                   and name == e["preparation"][0]+e["canonicalName"]]
    RESULTS.append(("twelve catalog-backed shortened preparations round trip", len(short_names)==12
                    and all(closed.processing_pairs().get(name)==(e["canonicalName"],e["preparation"])
                            for name,e in short_names),""))
    ambiguous = type(closed)(REPO)
    ambiguous._identity = {**entries, "重复的目录项":entries["生甘草"]}
    RESULTS.append(("alias collision cannot license a split","生甘草" not in ambiguous.processing_pairs(),""))

    # 7. 随访：栏名、章节、固定框架、时间轴、注释。
    def content(c, text): c.out["assess"]["content"] = text
    A = AUTHORED
    urgent = "如出现气促加重、高热不退，请立即到急诊就医。"
    check("M05: unknown bold label", variant("m05-label", lambda c: content(c, ASSESS.replace("**疗效评价标准**", "**医生特别提醒**"))), 1,
          blocking=["unattributed.assess.followup"])
    check("M05: authored text under another label", variant("m05-moved", lambda c: content(c, followup(A["efficacyCriteria"], A["reviewFocus"], urgent, A["lifestyle"]))), 1,
          where=("assess.followup", "moved", 2))
    check("M05: urgent sign not from the draft", variant("m05-urgent", lambda c: content(c, followup(A["reviewFocus"], A["efficacyCriteria"], "如出现气促加重、咯血，请立即到急诊就医。", A["lifestyle"]))), 1,
          where=("assess.followup", "not_in_raw", 1))
    check("M05: short server sentence in lifestyle", variant("m05-short", lambda c: content(c, followup(A["reviewFocus"], A["efficacyCriteria"], urgent, A["lifestyle"] + "勿熬夜。"))), 1,
          where=("assess.followup", "not_in_raw", 1))
    check("M05: prose hidden in a comment", variant("m05-comment", lambda c: content(c, ASSESS.replace("<!-- CDSS_RXAUDIT_DISABLED -->", "<!-- 建议加服止咳糖浆 -->"))), 1,
          where=("assess.followup", "not_in_raw", 1))
    def lifestyle_template(c):
        content(c, followup(A["reviewFocus"], A["efficacyCriteria"], urgent, "饮食作息请按本次调护建议安排。"))
        c.receipts["followup"]["sentences"] = template_hashes() + [sha("饮食作息请按本次调护建议安排")]
    check("M05: adopted draft replaced by a template line", variant("m05-replaced", lifestyle_template), 1, blocking=["missing.assess.authoredNotDelivered"])
    rows = [{**A["timeline"][0], "time": FIRST}, A["timeline"][1]]
    def tl(c, mutate):
        changed = json.loads(dumps(rows)); mutate(changed)
        content(c, followup(A["reviewFocus"], A["efficacyCriteria"], urgent, A["lifestyle"], block=timeline(changed)))
    check("M05 timeline: trigger not from its row", variant("tl-trigger", lambda c: tl(c, lambda r: r[0]["triggers"].append("痰色转黄时提前复诊"))), 1,
          where=("assess.followup", "not_in_raw", 1))
    check("M05 timeline: first time differs from the body", variant("tl-first", lambda c: tl(c, lambda r: r[0].update(time="三天后"))), 1,
          where=("assess.followup", "not_in_raw", 1))
    check("M05 timeline: action the draft never wrote", variant("tl-action", lambda c: tl(c, lambda r: r[1].update(action="加服止咳糖浆"))), 1,
          blocking=["unattributed.assess.followup"])
    check("M05 timeline: cannot deliver one raw row twice", variant("tl-clone", lambda c: tl(c, lambda r: r.append(r[1]))), 1,
          blocking=["unattributed.assess.followup"])
    check("M05 timeline: cannot repeat a single raw trigger", variant("tl-replicate", lambda c: tl(c, lambda r: r[0]["triggers"].append(r[0]["triggers"][0]))), 1,
          where=("assess.followup", "not_in_raw", 1))
    default = [{"time": FIRST, "action": "按时复诊，把服药后的变化和不适告诉医生", "indicators": ["咳嗽次数", "服药后有无不适", "是否按时服药"],
                "triggers": ["服药后主要症状没有好转或反而加重，或出现新的不适"]},
               {"time": "服药期间", "action": "每天留意症状变化，出现下列情况请提前就诊", "indicators": ["咳嗽次数", "新出现的不适或原有症状加重"],
                "triggers": ["服药后主要症状没有好转或反而加重，或出现新的不适", "症状突然明显加重时，请立即就医"]}]
    check("M05 timeline: registered default rows with draft indicators", variant("tl-default", lambda c: content(c, followup(A["reviewFocus"], A["efficacyCriteria"], urgent, A["lifestyle"], block=timeline(default)))), 0)
    def no_draft(c):
        content(c, TEMPLATE); c.receipts["followup"]["source"] = None
    check("M05: no draft, every sentence is the deterministic render", variant("m05-template", no_draft), 0)
    def no_draft_extra(c):
        content(c, TEMPLATE.replace("## 生活管理", "## 生活管理\n服药期间加服止咳糖浆。")); c.receipts["followup"]["source"] = None
    check("M05: no draft, extra sentence", variant("m05-template-extra", no_draft_extra), 1, where=("assess.followup", "not_in_raw", 1))
    check("M05: receipt digest of another output", variant("m05-digest", lambda c: c.receipts["followup"].update(digest=sha("别的输出"))), 1, blocking=["missing.assess.delivery"])
    for key, mutate in [("drop",lambda s:s.pop("timelineItems")), ("empty",lambda s:s.update(timelineItems=[])),
                        ("move",lambda s:s["timelineItems"].reverse()),
                        ("alter",lambda s:s["timelineItems"][0].update(action="已改动")),
                        ("extra",lambda s:s["timelineItems"][0].update(unexpected="其他信息"))]:
        case = Case("m05-wire-"+key).write()
        mutate(case.out["assess"])
        if key in ("extra","empty"):
            del case.receipts["followup"]["digest"]
        check("M05: wire "+key, case, 1, blocking=["missing.assess.delivery"])
    check("M05: receipt names a draft that was not captured", variant("m05-source", lambda c: c.receipts["followup"].update(source=sha("另一份稿"))), 1, blocking=["missing.assess.source"])

    # 8. --strict 的边界。
    check("--reference: rewriting alone does not fail the baseline arm", variant("ref", moved), 0, "--reference", absent=["unattributed.", "changed."])
    check("--reference: missing evidence still fails", variant("ref-missing", lambda c: c.trace.pop("west")), 1, "--reference", blocking=["missing.diagnose.westernDiagnosis"])
    def no_finish(c):
        for row in (c.trace["tcm"], c.trace["rx"]):
            del row["finishReason"]
    check("adopted calls without finishReason: reported", variant("finish", no_finish), 0)
    check("--require-finish-reason fails on them", variant("finish-required", no_finish), 1, "--require-finish-reason", blocking=["adopted.missingFinishReason"])
    check("--require-finish-reason passes when present", Case("finish-ok"), 0, "--require-finish-reason")
    # 路径里的方括号不能把相邻目录选进来。
    Case("same-x").write()
    c = Case("same-[x]")
    c.trace.pop("west")
    check("audit directory names are literal", c, 1, blocking=["missing.diagnose.westernDiagnosis"])
    def measured(name):
        c = Case("bound-" + name)
        c.trace["west"].update(task=None,stream=False,model="deepseek-v4-flash",sections=[["并行分工·西医半",14]])
        c.receipts["west"]={"key":"x","run":1,"stage":"diagnose","part":"western","t":3,"digest":digest(WEST)}
        for row in c.trace.values():
            row["processSession"] = "d"*32
        c.out["measurement"] = {"pipeline":"v2", "processSession":"d"*32, "forceFresh":True,
                                "sourceDigest":"a"*64, "pipelineDigest":"b"*64,
                                "traceRequests":[{"id":k, "stage":t["stage"]} for k,t in c.trace.items()]}
        return c
    gate="--require-prescription-adoption"
    def adopted(name):
        c=measured(name)
        c.receipts["adoption"]={"key":"x","run":1,"stage":"prescribe","part":"prescribe","t":5,
            "digest":sha(c.trace["rx"]["content"]),"processSession":"d"*32,"callIds":["rx"]}
        return c
    legacy=check("legacy draft is diagnostic only",measured("legacy-adoption"),0)
    present=check("strict adoption gate: verified call",adopted("strict-adoption"),0,gate)
    RESULTS.append(("M04: an old file cannot claim a verified decision",
                    bool(legacy and present) and legacy["prescription_adoption"]=={"verified":0,"unverified":1,"reasons":{"missing":1}}
                    and present["prescription_adoption"]=={"verified":1,"unverified":0,"reasons":{}}, ""))
    check("strict adoption gate: deleted decision",measured("deleted-decision"),1,gate,blocking=["missing.prescribe.adoption.missing"])
    for label,change,reason in [
        ("session",{"processSession":"e"*32},"session"),("empty",{"callIds":[]},"callIds"),
        ("unknown",{"callIds":["m05"]},"callIds"),("missing",{"callIds":[None]},"callIds"),
    ]:
        c=adopted("bad-adoption-"+label)
        c.receipts["adoption"].update(change)
        check("strict adoption gate: "+label,c,1,gate,blocking=["missing.prescribe.adoption."+reason])
    c=adopted("hidden-duplicate")
    c.trace["other"]={**c.trace["rx"],"t":4,"sys":"无法解析的另一份同文调用"}
    c.out["measurement"]["traceRequests"].append({"id":"other","stage":"prescribe"})
    check("strict adoption gate: unrecognized identical response",c,1,gate,blocking=["missing.prescribe.adoption.rawCall"])
    c=adopted("failed-duplicate")
    c.trace["other"]={**c.trace["rx"],"t":4,"failed":True}
    c.out["measurement"]["traceRequests"].append({"id":"other","stage":"prescribe"})
    check("strict adoption gate: rejected attempts never become eligible",c,0,gate)
    c = measured("retry")
    c.trace["failed"] = {**c.trace["tcm"], "status":0, "failed":True, "t":0}
    c.out["measurement"]["traceRequests"].append({"id":"failed", "stage":"diagnose"})
    check("a captured rejected attempt cannot replace the accepted draft", c, 0)
    for name, change in {
        "session":lambda c,m: c.trace["rx"].update(processSession="c"*32),
        "replay":lambda c,m: c.trace["tcm"].update(replay=True),
        "run":lambda c,m: c.trace["west"].update(run=True),
        "missing-id":lambda c,m: m["traceRequests"].pop(),
        "renamed-id":lambda c,m: m["traceRequests"][1].update(id="absent"),
        "wrong-stage":lambda c,m: m["traceRequests"][0].update(stage="prescribe"),
        "duplicate":lambda c,m: m["traceRequests"].append(m["traceRequests"][0]),
        "no-manifest":lambda c,m: m.pop("traceRequests"),
        "no-session":lambda c,m: m.pop("processSession"),
        "source-only":lambda c,m: c.out.update(measurement={"sourceDigest":"a"*64}),
    }.items():
        c = measured(name)
        change(c, c.out["measurement"])
        check("reject stale trace or broken manifest " + name, c, 1, blocking=["missing.traceScope"])
    donor = Case("donor").write()
    def borrowed(c):
        del c.trace["tcm"], c.trace["west"]
    check("--raw-trace: another arm's draft is not this arm's evidence", variant("borrowed", borrowed), 1, "--raw-trace", os.path.join(donor.dir, "trace"),
          blocking=["missing.foreignTrace.diagnose"])
    def truncated(c): c.trace["rx"].update(content=dumps(RX)[:-1], finishReason="length")
    check("length-truncated main draft is not evidence", variant("truncated", truncated), 1, blocking=["missing.prescribe"])
    def recovered(c):
        c.trace["rx"]["content"] = dumps(RX)[:-1]; del c.trace["rx"]["finishReason"]
    check("recovered draft without finishReason", variant("recovered", recovered), 1, blocking=["recovered.missingFinishReason"])
    empty = Case("empty"); os.remove(os.path.join(empty.dir, "x.r1.json")) if os.path.exists(os.path.join(empty.dir, "x.r1.json")) else None
    code = subprocess.run([sys.executable, "-I", "-B", SCRIPT, empty.dir, "--strict"], capture_output=True, cwd=REPO).returncode
    RESULTS.append(("no cases fails --strict", code == 1, f"exit {code}"))
    loose_code, loose, _ = run(variant("loose", moved).write(), strict=False)
    RESULTS.append(("without --strict the report still lists blocking reasons", loose_code == 0 and bool(loose) and "unattributed.diagnose.overview" in loose["blocking"], ""))

    # 9. 源码对不上时，登记项与模板回执都不算数（进程内，替身解析器）。
    g5 = load(SCRIPT, "g5_faithfulness")
    bare = load(os.path.join(REPO, "scripts", "quality", "g5-closed-templates.py"), "g5_closed_bare").Closed(os.path.join(WORK, "no-such-root"))
    stub = lambda inputs: json.loads(subprocess.check_output([sys.executable, "-I", "-B", os.path.join(WORK, "stub.py")], input=json.dumps(inputs).encode()))
    no_lift = g5.audit(variant("unverified-lift", nested_proposal).write().dir, parse=stub, closed=bare)["summary"]["blocking"]
    RESULTS.append(("M04: compiler must confirm nested field precedence", "missing.prescribe.envelope" in no_lift, str(sorted(no_lift))))
    unverified = g5.audit(Case("unverified").write().dir, parse=stub, closed=bare)["summary"]["blocking"]
    RESULTS.append(("unverifiable source: templates and projections are refused",
                    {"missing.assess.templateSource", "missing.prescribe.deletionLedger", "unattributed.diagnose.pathogenesis", "unattributed.diagnose.westernDiagnosis"} <= set(unverified),
                    str(sorted(unverified))))
    evidence = os.path.join(WORK, "G5-B-sentences.jsonl")
    chain, _, _, _ = planner_case("evidence")
    chain.out.update(question={"status":200},redFlags={"status":200},followup="skip")
    for stage in ("question","redFlags","diagnose","prescribe","assess"):
        chain.out[stage]["ms"] = 20
    chain.out["measurement"] = {"traceRequests":[{"id":k,"stage":t["stage"]} for k,t in chain.trace.items()],
                                "memoHits": {}, "concurrency":1, "shards":1, "direct":True, "forceFresh":True,
                                "processCpuMs":80, "stageCpuMs":dict.fromkeys(("question","red-flags","diagnose","prescribe","assess"), 12)}
    chain.out["measurement"]["processSession"]="3"*32
    chain.out["measurement"]["terminologyCache"]="empty-v1"
    for t in chain.trace.values():
        t["processSession"]="3"*32
        t["terminologyCache"]="empty-v1"
        t["usage"] = {"prompt_tokens":4500}
    chain.receipts["adoption"]={"key":"x","run":1,"stage":"prescribe","part":"prescribe","t":5,
                                "digest":sha(chain.trace["rx"]["content"]),"processSession":"3"*32,"callIds":["rx"]}
    code, ev_stats, _ = run(chain.write(), "--evidence", evidence, "--require-prescription-adoption")
    lines = [json.loads(line) for line in open(evidence)]
    shutil.copyfile(os.path.join(chain.dir,"report.json"),os.path.join(WORK,"G5-B.json"))
    def probe(suite, *pos):
        output = os.path.join(WORK, "G7.json" if suite=="g7-budget" else "proofs.json")
        result = subprocess.run([sys.executable,"-I","-B",os.path.join(os.path.dirname(SCRIPT),suite+".py"),
                                 chain.dir,*pos,"--strict","--json",output],cwd=REPO,capture_output=True,text=True)
        if not os.path.exists(output) or result.returncode not in (0,1):
            raise RuntimeError(result.stderr)
        return result.returncode, json.load(open(output))
    rc, report = probe("g7-budget")
    RESULTS.append(("G7: synthetic cold chain",rc==0,str(report[chain.dir]["failed"])))
    rc, audit = probe("g6-receipts",WORK)
    RESULTS.append(("G6: sentence and stage totals match G5 and G7",rc==0,str(audit)))
    for field,value in [("path","/formula/patentAndWestern/1/correspondingProblem"),
                        ("raw","westernMedicines/0/correspondingProblem"), ("call","rx"), ("sha","0"*16)]:
        with open(evidence, "w") as stream:
            for row in lines:
                if row.get("raw") == "westernMedicines/1/correspondingProblem":
                    row = {**row,field:value}
                stream.write(dumps(row)+"\n")
        rc, audit = probe("g6-receipts", WORK)
        RESULTS.append(("G6 rejects altered planner source "+field,
                        rc == 1 and "planner_source" in audit["I9"]["errors"], str(audit)))
    for field, value in [("path", "/formula/patentAndWestern/0/correspondingProblem"),
                         ("raw", "m04.plan.relationship/1"), ("sha", "0"*16)]:
        with open(evidence, "w") as stream:
            for row in lines:
                if row.get("raw") == "m04.plan.relationship/0":
                    row = {**row, field: value}
                stream.write(dumps(row)+"\n")
        rc, audit = probe("g6-receipts", WORK)
        RESULTS.append(("G6 rejects misplaced planning receipt "+field,
                        rc == 1 and "template" in audit["I9"]["errors"], str(audit)))
    with open(evidence, "w") as stream:
        stream.writelines(dumps(row)+"\n" for row in lines)
    with open(evidence,"a") as stream:
        stream.write(json.dumps(lines[0])+"\n")
    rc, audit = probe("g6-receipts",WORK)
    RESULTS.append(("G6: same case duplicate line changes both digest and count",rc==1 and
                    {"digest","count"} <= set(audit["I9"]["errors"]),str(audit)))
    with open(evidence,"w") as stream:
        stream.writelines(json.dumps(row, ensure_ascii=False)+"\n" for row in lines)
    RESULTS.append(("per-sentence evidence names call and raw field, no text",
                    code == 0 and all(set(l) <= {"key", "stage", "path", "sha", "verdict", "call", "raw"} for l in lines)
                    and any(l.get("call") == "rx" and l.get("raw") == "candidate/herbs/0/function" for l in lines), str(lines[:2])))
    assess = [r for r in lines if r["stage"] == "assess"]
    for category in ("in_raw","template"):
        count = ev_stats["sentence_in_raw"]["assess.followup"].get(category, 0)
        rows_seen = [r for r in assess if r["verdict"]==category]
        RESULTS.append(("M05: every counted "+category+" has a pointer and a digest",
                        count>0 and len(rows_seen)==count and all(r.get("raw") and r["sha"]!=sha("")[:16] for r in rows_seen),
                        f"{len(rows_seen)} != {count}"))
    authored = [r for r in assess if r["verdict"]=="in_raw"]
    RESULTS.append(("M05: model body and timeline link to the adopted call",
                    all(r.get("call")=="m05" for r in authored) and
                    {"lifestyle","reviewFocus","timeline/1/time","timeline/1/action","timeline/1/indicators/0","timeline/1/triggers/0"}
                    <= {r.get("raw") for r in authored}, str([r.get("raw") for r in authored])))
    PEAK["bytes"] = max(PEAK["bytes"], os.path.getsize(evidence))

if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--duplicate-herbs"]:
            duplicate_herb_tests()
        else:
            main()
    finally:
        shutil.rmtree(WORK, ignore_errors=True)
    failed = [r for r in RESULTS if not r[1]]
    for label, ok, detail in RESULTS:
        print(("ok   " if ok else "FAIL ") + label + ("" if ok else " — " + detail))
    kb = max(resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss, resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
    print(f"{len(RESULTS) - len(failed)}/{len(RESULTS)} passed; peak RSS {kb / 1024:.1f} MiB; largest single-run output {PEAK['bytes'] / 1024:.1f} KiB")
    sys.exit(1 if failed else 0)
