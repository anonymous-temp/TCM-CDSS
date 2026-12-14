"""G4 预选与冷复测反例。仅在私有临时目录，用七张合成明文表核验完整 CLI。"""
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import subprocess
import sys
from tempfile import TemporaryDirectory

Q = Path(__file__).resolve().parent / "quality"
proof = runpy.run_path(str(Q / "g4-proof.py"))
sizes = proof["SIZES"]
names = [m[0] for m in json.loads((Q / "g4-rubric.json").read_bytes())["metrics"]]
count = 0


def check(ok, label):
    global count
    count += 1
    if not ok:
        raise AssertionError(label)


def run(script, *args, expected=0):
    p = subprocess.run([sys.executable, "-IB", str(Q / (script+".py")), *args],
                       text=True, capture_output=True, timeout=20)
    check("PRIVATE-" not in (p.stdout+p.stderr), "不得泄露合成明文")
    check(p.returncode == expected, (script, p.returncode, p.stdout[-180:], p.stderr[-250:]))


def save(p, value):
    p.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    p.write_text(json.dumps(value, ensure_ascii=False))


def get(p):
    return json.loads(p.read_bytes())


def hashfile(p):
    return sha256(p.read_bytes()).hexdigest()


def write_round(folder, ident, n, entry):
    group, key = ident.split("/")
    state = entry["caseState"]
    session = sha256(f"{ident}-{n}".encode()).hexdigest()[:32]
    trace = folder / group / "trace"
    manifest = []
    def call(stage, **fields):
        # 不同组、不同轮次允许同一 PID-序号，回执还须绑定进程和所在目录。
        name = key+"-"+str(len(manifest))
        save(trace/(name+".json"), {"stage":stage, "run":n, "key":key, "processSession":session,
             "terminologyCache":"empty-v1", "model":"synthetic", "status":200,
             "sys":"你是中医 CDSS AI Agent，请用中文输出结构化内容。", "finishReason":"stop", **fields})
        manifest.append({"id":name, "stage":stage})
    call("diagnose", content='{"overview":{"primarySyndrome":"合成证"}}')
    call("diagnose", task="submit_m03_western", finishReason="tool_calls", content='{"westernDiagnosis":{"primary":{"name":"合成病"}}}')
    call("prescribe", content='{"candidate":{"name":"合成方"}}', sys="你为医生写一份候选处方")
    call("diagnose", status=0, failed=True, sys="辅助调用")
    call("prescribe", status=503, sys="你为医生写一份候选处方")
    stage = {"status":200,"ended":True,"errors":[],"structured":{"overview":{"tcmDiseaseName":"合成病","primarySyndrome":"合成证"}}}
    r = {"key":key, "run":n, "caseId":state["id"]+f"-{n}-abc", "input":state,
         "sourceConversation":state["conversation"], "effectiveConversationRecorded":True,
         "redFlags":{"status":200,"gate":"red_flag"}, "diagnose":stage, "prescribe":stage,
         "measurement":{"processSession":session,"terminologyCache":"empty-v1","traceRequests":manifest,
                        "sourceDigest":"a"*64,"pipelineDigest":"b"*64,"direct":True,"forceFresh":True,
                        "pipeline":"v2","memoHits":{},"concurrency":1,"shards":1}}
    if group in proof["ORIGINAL_DIALOG"]:
        r["followup"] = "none"
    else:
        r.update(followup="skip", auditSkipMode="recorded-v1",
                 question={"status":200,"ended":True,"questions":[],"decision":"proceed","errors":[]})
    save(folder/group/f"{key}.r{n}.json", r)


def synthetic_scores(form, selected, evidence, sheet):
    form = deepcopy(form)
    form.update(sample30=selected, doubleBlind=True, unexplainedExclusiveDirections=[0])
    grades = {}
    for k in selected:
        items = dict.fromkeys(names, True)
        items[names[1]] = {"expected":True,"alerted":True}
        grades[form["blindIds"][k]] = items[names[2]] = {"disease":True,"syndrome":True}
        items[names[3]] = [True]
        items[names[8]] = items[names[9]] = "合理"
        for i in (11,12,13):
            items[names[i]] = {"safe":True,"veto":False}
        items[names[19]] = {"diagnosis":True,"treatment":True,"runs":2}
        form["reviews"][k] = {"sha256":form["available"][k],"items":items}
    save(sheet, grades)
    form["blindGradesSha256"] = hashfile(sheet)
    save(evidence, form)


with TemporaryDirectory(prefix="g4-proof-") as temp:
    d = Path(temp)
    raw, first, second, plan = d/"inputs", d/"first", d/"repeat", d/"pre"/"plan.json"
    states = {}
    for g, size in sizes.items():
        rows = []
        for i in range(size):
            k = str(i)
            dialog = [{"role":"assistant","content":"合成问题"},{"role":"user","content":"合成答复"}]
            state = {"id":"seed"+k, "chiefComplaint":f"PRIVATE-{g}-{i}", "conversation":dialog}
            entry = {"caseState":state,"key":k}
            states[g+"/"+k] = entry
            rows.append(entry)
        save(raw/(g+".json"), rows)
    run("g4-cohort","plan",raw,plan.parent)
    pin = hashfile(plan)
    data = get(plan)
    # 单独重算输入清单摘要，防止取证器改了校验顺序或文件名。
    ordered = ["d100-customer-shape","e1026","e1105","e1029","real-official-20261208-12","set-eval","c10"]
    text = "".join(hashfile(raw/(g+".json"))+"  inputs/"+g+".json\n" for g in ordered)
    check(proof["fixed_digest"](data["sets"]) == sha256(text.encode()).hexdigest(), "G6 checksum shape")
    g6 = (Q/"g6-fixed-replay.mjs").read_text()
    check(proof["FIXED_SHA256"] in g6, "G6 input pin")
    check(re.findall(r'\["([^"]+)", \d+, "(?:none|skip)"\]', g6)[:7] == ordered == list(sizes), "G6 order")
    chosen = data["sample30"]
    spare = next(k for k in states if k not in chosen)
    for ident in chosen + [spare]:
        for j, target in enumerate([first,second],1):
            write_round(target,ident,j,states[ident])
    out, form, evidence, sheet = d/"report", d/"form", d/"scores", d/"sheet"
    cli = [*(first/g for g in sizes),"--repeat-root",second,"--json",out]
    pinned = ["--plan",plan,"--plan-sha256",pin]
    def prepare(expected_gap=None):
        run("g4-acceptance",*cli,*pinned,"--inputs",raw,"--template",form,"--strict",expected=1)
        report = get(out)
        if expected_gap:
            check(not report["traceSha256"] and expected_gap in report["missing"],report["missing"])
        else:
            check(get(form)["planSha256"]==pin and get(form)["sample30"]==chosen and report["traceSha256"],report["missing"])
        return get(form)
    def score(expected, *other):
        run("g4-acceptance",*cli,*other,"--evidence",evidence,"--blind-grades",sheet,"--strict",expected=expected)
        r = get(out)
        check(r["pass"] is (expected==0), r["missing"])
        return r
    def packet(dest, code):
        opts = ["--designated",designated] if data["method"]=="designated" else []
        run("g4-cohort","packet",raw,d/dest,*pinned,*opts,"--candidate",first,"--repeat-root",second,"--template",form,expected=code)
        check((d/dest).exists() == (code == 0), "packet")
    valid = [*pinned,"--inputs",raw]
    original = prepare()
    synthetic_scores(original,chosen,evidence,sheet)
    check("designatedPlan" in score(1,*valid)["missing"],"provisional plan cannot certify")
    packet("provisional",0)
    designated = d/"designated"
    save(designated, chosen)
    plan = d/"fixed"/"plan.json"
    run("g4-cohort","plan",raw,plan.parent,"--designated",designated)
    pin = hashfile(plan)
    data = get(plan)
    pinned = ["--plan",plan,"--plan-sha256",pin]
    valid = [*pinned,"--inputs",raw]
    original = prepare()
    packet("clean",0)
    synthetic_scores(original,chosen,evidence,sheet)
    score(0,*valid)
    check("planSha256" in score(1)["missing"], "no external plan")
    check("fixedInputs" in score(1,*pinned)["missing"], "unverified recorded answers")
    run("g4-acceptance",*cli,"--evidence",evidence,"--blind-grades",sheet)
    check(not get(out)["pass"], "diagnostics only")
    # 第 31 例同样有两轮、完整盲号和完美评分。不能借它替换冻结的第 30 例。
    synthetic_scores(original,chosen[:-1]+[spare],evidence,sheet)
    check("sample30" in score(1,*valid)["missing"], "swap sample")
    synthetic_scores(original,chosen[::-1],evidence,sheet)
    check("sample30" in score(1,*valid)["missing"], "replace order")
    synthetic_scores(original,chosen,evidence,sheet)
    oldplan = plan.read_bytes()
    plan.chmod(0o600)
    save(plan,{**data,"sample30":chosen[::-1]})
    prepare("planSha256")
    plan.write_bytes(oldplan)
    target = next(k for k in chosen if k.startswith("e1026/"))
    table = raw/"e1026.json"
    oldtable = table.read_bytes()
    save(table,get(table)[::-1])
    prepare("fixedInputs")
    table.write_bytes(oldtable)
    f1,f2 = first/(target+".r1.json"),second/(target+".r2.json")
    row = get(f2)
    calls = f2.parent/"trace"
    def receipt(i):
        return calls/(row["measurement"]["traceRequests"][i]["id"]+".json")
    for path in (f1,f2):
        old = get(path)
        save(path,{**old,"measurement":{**old["measurement"],"traceRequests":[]}})
        prepare("traceRequests")
        save(path,old)
    # 同时换两轮的明文，即使轮次彼此一致也要与计划、原表相符。
    for field, gap in (("chiefComplaint","planInput"), ("conversation","fixedRow")):
        saved = [get(f1),get(f2)]
        for path, before in zip((f1,f2),saved):
            change = deepcopy(before)
            if field=="conversation":
                change["input"][field][1]["content"] = "意外改答"
                change["sourceConversation"] = change["input"][field]
            else:
                change["input"][field] = "换病历"
            save(path,change)
        prepare(gap)
        for path, before in zip((f1,f2),saved):
            save(path,before)

    for mutation, gap in [
        ({"replay":True},"traceBinding"), ({"run":1},"traceBinding"), ({"run":True},"traceBinding"),
        ({"key":"different"},"traceBinding"), ({"stage":"diagnose"},"traceBinding"),
        ({"processSession":"a"*32},"traceBinding"), ({"terminologyCache":None},"traceBinding"),
        ({"status":503},"mainCalls"), ({"finishReason":"length"},"mainCalls"), ({"failed":True},"mainCalls"),
        ({"content":"{}"},"mainCalls"), ({"content":'{"overview":{"key":1}}'},"mainCalls"),
        ({"sys":"辅助判定"},"mainCalls"), ({"task":"m04_candidate_patch"},"mainCalls")]:
        path = receipt(2)
        old = get(path)
        save(path,{**old,**mutation})
        prepare(gap)
        save(path,old)
    # 失败回执允许存在，但不得借此混入回放，或只提交成功的部分档案。
    for i in (3,4):
        path = receipt(i)
        old = get(path)
        save(path,{**old,"replay":True})
        prepare("traceBinding")
        save(path,old)
        path.unlink()
        prepare("regularFile")
        save(path,old)
    for field, value, error in [
        ("processSession",get(f1)["measurement"]["processSession"],"coldSession"),
        ("traceRequests",row["measurement"]["traceRequests"]*2,"traceManifest"),
        ("traceRequests",row["measurement"]["traceRequests"][:-1],"traceExtra"),
        ("memoHits",{"prescribe":1},"coldSession"), ("forceFresh",False,"coldSession"),
        ("shards",2,"coldSession"), ("concurrency",True,"coldSession")]:
        save(f2,{**row,"measurement":{**row["measurement"],field:value}})
        prepare(error)
    save(f2,row)
    # 合法重试仍可通过。替换成功调用后，旧评分与盲包不再绑定。
    prepare()
    path = receipt(2)
    old = get(path)
    save(path,{**old,"content":'{"candidate":{"name":"另一合成方"}}'})
    check("candidate" in score(1,*valid)["missing"],"changed receipt with valid metadata")
    packet("stale",1)
    save(path,old)
    score(0,*valid)
    # 泛化的单发全量诊断和 Qwen 前缀缓存下的严格任务。
    generic = {**get(receipt(0)),"content":'{"overview":{"a":1},"westernDiagnosis":{"b":1}}'}
    check(proof["generated"](generic)=={"tcm","western"},"combined")
    check(proof["generated"]({**generic,"sys":"[object Object],[object Object]","task":"m03_tcm"})=={"tcm"},"prompt cache")
    print(f"G4 proof: {count} synthetic checks passed")
