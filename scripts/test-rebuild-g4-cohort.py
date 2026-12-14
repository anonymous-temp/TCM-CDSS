"""七组匿名复测的正反例。只在临时目录创建合成材料。"""
from collections import Counter
import json
from hashlib import sha256
from pathlib import Path
import subprocess
import sys
import tempfile


def run(name, *args, ok=0):
    p = subprocess.run([sys.executable,"-IB",str(Path(__file__).parent/"quality"/(name+".py")),*args],
                       capture_output=True, text=True, timeout=20)
    if p.returncode != ok:
        raise AssertionError((name, p.returncode,p.stdout[-200:],p.stderr[-200:]))


def save(dst, data):
    dst.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    dst.write_text(json.dumps(data,ensure_ascii=False))


def load(p):
    return json.loads(p.read_bytes())


with tempfile.TemporaryDirectory() as tmp:
    d=Path(tmp)
    sizes={"c10":10,"d100-customer-shape":100,"e1026":11,"e1029":34,"e1105":17,
           "real-official-20261208-12":164,"set-eval":90}
    inputs=d/"inputs"
    for group,n in sizes.items():
        save(inputs/(group+".json"),[{"key":"PRIVATEKEY"+str(i),"gold":"GOLDPRIVATE",
              "caseState":{"id":"SESSIONPRIVATE","patient":{"age":48,"sex":"男","name":"PRIVATEPATIENT"},
              "chiefComplaint":f"合成输入{list(sizes).index(group)+1}样本{i}",
              "symptoms":{"现病史":"测试文字","姓名":"PRIVATEPATIENT"},
              "conversation":([{"role":"user","content":"合成对话","id":"PRIVATEUSER"}]
                              if group in ("real-official-20261208-12","e1029") else
                              [{"role":"assistant","content":"既往问题"},{"role":"user","content":"既往答复"}])}} for i in range(n)])
    def plan(name, *args, ok=0):
        run("g4-cohort","plan",inputs,d/name,*args,ok=ok)
    plan("pick")
    plan("pick",ok=1)
    a=load(d/"pick"/"plan.json")
    keys=a["sample30"]
    pin=sha256((d/"pick"/"plan.json").read_bytes()).hexdigest()
    assert a["method"]=="provisional" and len(keys)==len(set(a["identities"].values()))==30
    assert set(k.split("/")[0] for k in keys)==set(sizes)
    plan("second")
    assert a==load(d/"second"/"plan.json")
    save(d/"fixed",keys[::-1])
    plan("fixed-pick","--designated",d/"fixed")
    fixed=load(d/"fixed-pick"/"plan.json")
    assert fixed["method"]=="designated" and fixed["sample30"]==keys[::-1]
    for i,bad in enumerate((keys[:-1],keys+["alien/1"],keys[:-1]+keys[:1],keys[:-1]+["../1"])):
        save(d/"bad",bad)
        plan("bad-pick","--designated",d/"bad",ok=1)
    g=inputs/"c10.json"
    saved=load(g)
    rows=load(g)
    for i,x in enumerate(rows):
        x["caseState"]={**rows[0]["caseState"],"id":str(i)}
    save(g, rows)
    save(d/"duplicate",["c10/PRIVATEKEY0","c10/PRIVATEKEY1"]+[k for k in keys if not k.startswith("c10/")][:28])
    plan("duplicates","--designated",d/"duplicate",ok=1)
    save(g,saved)
    b=d/"candidate"
    repeats=d/"repeats"
    template=d/"form"
    for group in sizes:
        for entry in load(d/"pick"/(group+".json")):
            key=entry["key"]
            state=entry["caseState"]
            record={**state, "conversation":state["conversation"] if group in ("real-official-20261208-12","e1029") else []}
            for j,folder in enumerate((b,repeats),1):
                stage={"status":200,"ended":True,"structured":{"overview":{"tcmDiseaseName":"合成病名","primarySyndrome":"合成证名"}}}
                session=sha256(f"{group}/{key}/{j}".encode()).hexdigest()[:32]
                calls=[]
                for task,part,answer in (
                    ("m03_tcm","diagnose",{"overview":{"primarySyndrome":"合成证名"}}),
                    ("m03_western","diagnose",{"westernDiagnosis":{"primary":{"name":"合成病名"}}}),
                    ("m04_proposal","prescribe",{"candidate":{"name":"合成方"}})):
                    call={"id":f"{session}-{task}","stage":part}
                    calls.append(call)
                    save(folder/group/"trace"/(call["id"]+".json"),{**call, "key":key,"run":j,"task":task,
                         "processSession":session,"terminologyCache":"empty-v1","model":"fixture","status":200,
                         "sys":"你是中医 CDSS AI Agent","finishReason":"stop","content":json.dumps(answer)})
                run_row={"key":key,"run":j,"caseId":f"{state['id']}-{j}-{session}","gold":"GOLDPRIVATE",
                    "sourceConversation":state["conversation"],"effectiveConversationRecorded":True,
                    "followup":"none","input":record,"diagnose":stage,"prescribe":stage,
                    "measurement":{"sourceDigest":"b"*64,"pipelineDigest":"c"*64,"direct":True,"forceFresh":True,
                                   "terminologyCache":"empty-v1","processSession":session,"traceRequests":calls,
                                   "concurrency":1,"shards":1,"pipeline":"v2","memoHits":{"diagnose":0}}}
                if group not in ("real-official-20261208-12","e1029"):
                    run_row.update(followup="skip",question={"status":200,"ended":True,"errors":[],"decision":"proceed","questions":[]})
                save(folder/group/f"{key}.r{j}.json",run_row)
    def refresh():
        run("g4-acceptance",*[b/group for group in sizes],"--repeat-root",repeats,"--template",template,"--plan",d/"pick"/"plan.json",
            "--plan-sha256",pin,"--inputs",inputs,"--strict",ok=1)
    refresh()
    def packet(name, ok=1):
        run("g4-cohort","packet",inputs,d/name,"--plan",d/"pick"/"plan.json",
            "--plan-sha256",pin,"--candidate",b,"--repeat-root",repeats,"--template",template,ok=ok)
        if ok!=0:
            assert not (d/name).exists()
    packet("review",0)
    docs=load(d/"review"/"diagnoses.json")
    blank=load(d/"review"/"grades.blank.json")
    assert sorted(docs)==sorted(blank)==sorted(load(template)["blindIds"].values())
    assert all(v=={"disease":None,"syndrome":None} for v in blank.values())
    assert len(docs)==30 and "PRIVATE" not in json.dumps(docs) and "PRIVATE" not in json.dumps(blank)
    assert all((d/"review"/f).stat().st_mode & 0o777 == 0o400 for f in ("diagnoses.json","grades.blank.json"))
    base=repeats/(keys[0]+".r2.json")
    orig=load(base)
    prior=load(b/(keys[0]+".r1.json"))
    for patch in ({"caseId":prior["caseId"]},{"input":{}},{"measurement":{**orig["measurement"],"memoHits":{"diagnose":1}}},
                  {"measurement":prior["measurement"]},{"measurement":{**orig["measurement"],"terminologyCache":None}},
                  {"diagnose":{**orig["diagnose"],"structured":{"terminologyMappings":[{"cache":"hit"}]}}},
                  {"sourceConversation":[{"role":"user","content":"替换问答"}]},
                  {"auditSkipMode":"fixed-v1"},
                  *({part:{**orig[part],**delta}} for part in ("diagnose","prescribe") for delta in
                    ({"status":503},{"ended":False},{"errors":["failed"]},{"reuse":True},{"structured":{}}))):
        save(base,{**orig,**patch})
        packet("changed")
        refresh()
        packet("changed-with-new-template")
    save(base,orig)
    first=b/(keys[0]+".r1.json")
    old=load(first)
    save(first,{**old,"prescribe":{**old["prescribe"],"reuse":True}})
    refresh()
    packet("reused-first")
    save(first,old)
    refresh()
    original=load(template)
    original["blindIds"][keys[0]]="d"*64
    save(template,original)
    packet("fake-blind-id")
    refresh()
    followups=[k for k in keys if k.split("/")[0] not in ("real-official-20261208-12","e1029")]
    for ident in followups:
        for i,folder in enumerate((b,repeats),1):
            path=folder/(ident+f".r{i}.json")
            r=load(path)
            r.update(auditSkipMode="recorded-v1",followup="skip",effectiveConversationRecorded=True,
                     question={"status":200,"ended":True,"errors":[],"decision":"proceed","questions":[]})
            r["input"]["conversation"]=r["sourceConversation"]
            save(path,r)
    refresh()
    packet("recorded",0)
    paths=[b/(followups[0]+".r1.json"),repeats/(followups[0]+".r2.json")]
    for change in ("erase","mixed","question"):
        for path in paths:
            r=load(path)
            if change=="erase":
                r["input"]["conversation"]=[]
            if change=="mixed":
                del r["auditSkipMode"]
                r["input"]["conversation"]=[]
            if change=="question":
                r["question"]["ended"]=False
                r["auditSkipMode"]="recorded-v1"
                r["input"]["conversation"]=r["sourceConversation"]
            save(path,r)
        refresh()
        packet("forged-"+change)
    for path in paths:
        r=load(path)
        r["question"]["ended"]=True
        save(path,r)
    refresh()
    packet("recorded-again",0)
    save(g,saved[::-1])
    packet("swapped-inputs")
    assert len(list(d.glob("review/*")))==2
    print("G4 sample tests passed",dict(Counter(k.split("/")[0] for k in keys)))
