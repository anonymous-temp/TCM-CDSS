#!/usr/bin/env python3
"""从真实的输入解析器、规则和药典表核对固定提示。所有病例与回执均为合成。"""
import copy
import hashlib
import json
from pathlib import Path
import runpy
import tempfile

scripts=Path(__file__).resolve().parent
quality=scripts/"quality"
g5=runpy.run_path(str(quality/"g5-faithfulness.py"))
g6=runpy.run_path(str(quality/"g6-receipts.py"))
fixtures=runpy.run_path(str(scripts/"test-rebuild-g5-faithfulness.py"))
lookup=g5["load_closed"]().Closed(str(scripts.parent))
parse=g5["parse_rows"]
proofs=g5["precaution_proofs"]
case=fixtures["Case"]
raw_input={"patient":{"age":"32","sex":"女","gender":"女"},"chiefComplaint":"大便溏薄1月",
           "symptoms":{"现病史":"大便溏薄1月","过敏史":"无","用药史":"无"},"conversation":[]}
names=["牡丹皮","桂枝","白术"]
method="饭前温服"
prefix="如有孕期用药问题，请告知医生。"
suffix="牡丹皮为孕妇慎用药，桂枝为孕妇慎用药"
admin="本方汤药宜饭前温服"
rows=[{"name":name,"dose":"原量"} for name in names]
cand={"herbs":rows,"decoction":{"method":method}}
gate={"status":200,"gate":"needs_information","mode":"limited_dose","redFlags":[]}

def fixture(n, kind):
    c=case(n)
    c.out.update(input=copy.deepcopy(raw_input),effectiveConversationRecorded=True,redFlags=copy.deepcopy(gate))
    c.out["diagnose"]["errors"]=[]
    raw=json.loads(c.trace["rx"]["content"])
    raw["candidate"].update(copy.deepcopy(cand))
    raw["nonPharma"].update(diet="忌辛辣",precautions=[prefix])
    c.trace["rx"]["content"]=fixtures["dumps"](raw)
    final=c.out["prescribe"]["structured"]
    final["formula"]["candidates"]=[copy.deepcopy(raw["candidate"])]
    final["nonPharma"]=copy.deepcopy(raw["nonPharma"])
    final["nonPharma"]["precautions"]=[admin+"。",prefix] if kind=="admin" else [prefix+suffix+"。"]
    return c.write(), final, raw

n=0
def expect(value,want):
    global n
    n+=1
    assert value==want,(n,value,want,lookup.status)

def changed(data,update):
    result=copy.deepcopy(data)
    update(result)
    return result

with tempfile.TemporaryDirectory() as root:
    case.__init__.__globals__["WORK"]=root
    c,a,raw=fixture("a","admin")
    p,b,_=fixture("b","pregnancy")
    obs=proofs(c.dir,parse)
    proof=obs["x"]
    expect(proof["labels"],[["牡丹皮","caution"],["桂枝","caution"],None])
    expect([proof[k] for k in ("gate","mode","administration","alcohol","unknown")],
           ["needs_information","limited_dose",True,False,True])
    def verify(value,report=proof,source=raw,output=c.out):
        return lookup.added_precautions(output,value,source,report)
    pointer="/nonPharma/precautions/0"
    expect(verify(a),{(pointer,admin):("m04.dose.add",)})
    expect(verify(b),{(pointer,suffix):("m04.pregnancy.labels",0)})
    for output in [a,b]:
        for change in [dict(gate="red_flag"),dict(mode="non_dose_only"),dict(status=503),dict(redFlags=[{}])]:
            expect(verify(output,output={"redFlags":{**gate,**change}}),{})
        for report in [None,{},dict(proof,mode="full_dose"),dict(proof,gate="ready")]:
            expect(verify(output,report),{})
        for edit in [lambda v:v["formula"]["candidates"][0]["herbs"].clear(),
                     lambda v:v["formula"]["candidates"][0]["herbs"][0].update(dose=""),
                     lambda v:v["formula"]["candidates"].append(copy.deepcopy(cand)),
                     lambda v:v["nonPharma"]["precautions"].append(v["nonPharma"]["precautions"][0])]:
            expect(verify(changed(output,edit)),{})
    def setlines(value,*lines):
        return changed(value,lambda v:v["nonPharma"].update(precautions=list(lines)))
    def change_method(payload, value):
        item=payload.get("candidate") or payload["formula"]["candidates"][0]
        item["decoction"]["method"]=value
    for value in ["饭前加倍服","饭后温服"]:
        injected=changed(a,lambda data:change_method(data,value))
        check=setlines(injected,"本方汤药宜"+value+"。",prefix)
        expect(verify(check),{})
        if value=="饭前加倍服":
            expect(verify(check,source=changed(raw,lambda data:change_method(data,value))),{})
    for report in [dict(proof,administration=False),dict(proof,alcohol=True)]:
        expect(verify(a,report),{})
    for report in [dict(proof,unknown=False),dict(proof,labels=[None,None,None]),
                   dict(proof,labels=[["牡丹皮","prohibited"],["桂枝","caution"],None])]:
        expect(verify(b,report),{})
    def checkline(value,*lines):
        expect(verify(setlines(value,*lines)),{})
    for text in [admin.replace("前","后"),admin+"并加量",admin.replace("宜",""),admin+"。请停药"]:
        checkline(a,text+"。",prefix)
    checkline(a,prefix,admin+"。")
    for text in [suffix.replace("慎","禁"),suffix.split("，")[0],"，".join(reversed(suffix.split("，"))),suffix+"，白术为孕妇慎用药"]:
        checkline(b,prefix+text+"。")
    checkline(b,"改了前文。"+suffix+"。")
    checkline(b,suffix+"。")
    expect(verify(changed(b,lambda v:v["formula"]["candidates"][0]["herbs"].reverse())),{})
    expect(verify(setlines(a,admin+"。","睡前温服。"),source=setlines(raw,"睡前温服。")),{})
    expect(proofs(c.dir,lambda _:[dict(proof,digest="0"*64)]),{})
    expect(proofs(c.dir,lambda _:[]),{})
    for base in [dict(raw_input,safetyGate={"status":"ready"}),dict(raw_input,clinicalFacts={}),dict(raw_input,chiefComplaint="")]:
        expect(proofs(c.dir,lambda q:parse([{**q[0],"base":base}])),{})
    # 真正的 G5 预处理和来源记录。候选复算时不得用另一条病例或另一份已写出的正文替代。
    for obj,word in [(c,admin),(p,suffix)]:
        evidence=[]
        report=g5["audit"](obj.dir,evidence=evidence)
        checked=[r for r in evidence if g6["precaution_origin"](r)]
        expect(len(checked),1)
        expect(checked[0]["sha"],hashlib.sha256(word.encode()).hexdigest()[:16])
        expect(g6["replay_precautions"](Path(obj.dir),evidence),checked)
        counts={"cases":1,"missing_main":{},"sentence_in_raw":{"prescribe.nonPharma":{"template":1}}}
        def errors(items):
            return g6["check_sentences"]({"x":{}},{},counts,items,precautions=checked)["errors"]
        expect(errors(checked).get("template",0),0)
        for k,v in [("sha","1"*16),("path","/nonPharma/precautions/1"),("raw","m04.toxicity.notice"),("call","rx")]:
            expect(errors([dict(checked[0],**{k:v})]).get("template"),1)
        expect(errors(checked*2).get("template"),1)
        expect(errors([]).get("missing_template"),1)

print("G5/G6 controlled precautions:",n,"checks")
