#!/usr/bin/env python3
"""G5 方名展示约定。只允许逐项重算的展示变动，保留原文相同率。"""
from pathlib import Path
from copy import deepcopy
import json
import runpy
import subprocess
import sys
import tempfile

scripts = Path(__file__).resolve().parent
g5 = runpy.run_path(str(scripts / "quality/g5-faithfulness.py"))
fixtures = runpy.run_path(str(scripts / "test-rebuild-g5-faithfulness.py"))
closed = g5["load_closed"]().Closed(str(scripts.parent))
assert closed.formula_label_policy()
job, replay = g5["formula_label_job"], g5["replay_formula_labels"]
overview = dict(tcmDiseaseName="感冒", primarySyndrome="风寒束表证", recommendedFormulaNames=["桂枝汤"])
case = dict(effectiveConversationRecorded=True, measurement={"pipeline":"v2"},
            diagnose=dict(status=200, ended=True, errors=[], structured=dict(overview=overview)))

def make(before="桂枝汤加减", after="桂枝汤", names="桂枝 白芍 炙甘草 生姜 大枣", analysis="合成方义。"):
    row = dict(name=before, herbs=[dict(name=n) for n in names.split()], formulaAnalysis=analysis)
    return deepcopy(case), dict(candidate=row), dict(overview=deepcopy(overview), formula=dict(candidates=[dict(deepcopy(row), name=after)]))

good = job(*make())
own = job(*make("本例辨证组方","自拟方"))
assert good and own
for before, after in [("桂枝汤加减","其他方"),("自拟方","桂枝汤"),("桂枝汤","自拟方"),("桂枝汤","桂枝汤加减")]:
    assert job(*make(before,after)) is None
for mutate in [
        lambda c,b,d: c.update(effectiveConversationRecorded=False),
        lambda c,b,d: c["diagnose"].update(reuse=True),
        lambda c,b,d: c["measurement"].update(pipeline="v1"),
        lambda c,b,d: d["overview"].update(recommendedFormulaNames=["其他方"]),
        lambda c,b,d: b["candidate"]["herbs"].pop(),
        lambda c,b,d: d["formula"]["candidates"].append({}),
        lambda c,b,d: d["formula"]["candidates"][0].update(identityDeclassified=True)]:
    triplet = make()
    mutate(*triplet)
    assert job(*triplet) is None
a,b,d=make("本例辨证组方","自拟方")
b["candidate"]["baseFormulas"] = [{"name":"其他方"}]
assert job(a,b,d) is None
assert job(*make(names="桂枝 桂枝")) is None
queue = [good,own,job(*make(names="桂枝 白芍 炙甘草 生姜 大枣 郁金")),
         job(*make(analysis="去原方生姜。")), job(*make("未收录合成汤加减","未收录合成汤"))]
assert all(queue)
requests = [req for req,_ in queue]
actual = g5["parse_rows"](requests)
assert actual == [good[1],own[1],None,None,None], actual
assert replay(queue,lambda _:actual,closed) == 2
for bad in ([],actual[1:], [actual[1],actual[0],None,None,None],
            [dict(good[1],digest=""),dict(own[1],kind="original"),None,None,None]):
    assert replay(queue,lambda _:bad,closed)==0
registry = g5["load_closed"]().Closed(str(scripts.parent))
registry.src._text["src/lib/delivered-surface.ts"] = closed.src.text("src/lib/delivered-surface.ts").replace("!claimsEdits && candidateIsOriginalFormula","candidateIsOriginalFormula")
assert replay(queue,lambda _:actual,registry) == 0

# 接进实际审计，核对回执、改药、方义和统计。合成稿按夹具解析，方名使用上面同一输入的真实重算值。
def parse(rows):
    if rows and rows[0].get("stage")=="formula_label":
        assert rows == [good[0]]
        return actual[:1]
    return json.loads(subprocess.check_output([sys.executable,"-IB","-c",fixtures["STUB"]],input=json.dumps(rows).encode()))

def audit(folder, *, signed=True, alter=False, rewrite=False):
    c = fixtures["Case"](folder)
    a,b,d = make()
    c.out["effectiveConversationRecorded"]=True
    c.out["diagnose"].update(errors=[])
    c.out["diagnose"]["structured"]["overview"].update(a["diagnose"]["structured"]["overview"])
    row=b["candidate"]
    for h in row["herbs"]:
        h["dose"]="3g"
    raw=json.loads(c.trace["rx"]["content"])
    raw.update(b)
    c.trace["rx"]["content"]=fixtures["dumps"](raw)
    payload=c.out["prescribe"]["structured"]
    payload["overview"]=d["overview"]
    payload["formula"]["candidates"]=[dict(deepcopy(row),name="桂枝汤")]
    delivered=payload["formula"]["candidates"][0]
    if alter:
        delivered["herbs"][0]["dose"]="4g"
    if rewrite:
        delivered["formulaAnalysis"]="另一条未经采纳的方义。"
    session="d"*32
    for t in c.trace.values():
        t.update(processSession=session)
    c.out["measurement"]=dict(pipeline="v2",processSession=session,traceRequests=[
        {"id":ident,"stage":t["stage"]} for ident,t in c.trace.items()])
    if signed:
        c.receipts["rx"]=dict(key="x",stage="prescribe",part="prescribe",run=1,
                              processSession=session,digest=fixtures["digest"](raw),callIds=["rx"],t=6)
    return g5["audit"](c.write().dir,parse=parse,closed=closed)["summary"]

with tempfile.TemporaryDirectory() as tmp:
    def run(**kw):
        return audit(str(Path(tmp)/"fixture"),**kw)
    ok=run()
    stat=ok["field_same"]["prescribe.formulaName"]
    assert stat=={"changed":1,"rate":0.0,"accounted":1}, (stat,ok["blocking"],ok["prescription_adoption"])
    error="changed.prescribe.formulaName"
    assert error not in ok["blocking"] and error in run(signed=False)["blocking"]
    changed=run(alter=True)["blocking"]
    assert error in changed and changed.get("changed.prescribe.herbs.dose")
    assert run(rewrite=True)["blocking"].get("unattributed.prescribe.formula",0)>ok["blocking"].get("unattributed.prescribe.formula",0)
print("G5 formula label provenance and controls passed")
