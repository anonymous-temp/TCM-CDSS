#!/usr/bin/env python3
"""只用固定输入选取一致性复测样本。解盲映射与医学组空白表分开保管。"""
import argparse
from collections import Counter
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import runpy
import tempfile

SIZES = {"c10": 10, "d100-customer-shape": 100, "real-official-20261208-12": 164,
         "e1029": 34, "e1105": 17, "e1026": 11, "set-eval": 90}
ORIGINAL_DIALOG = {"real-official-20261208-12", "e1029"}
N = 30


def check(ok, code):
    if not ok:
        raise ValueError(code)


def require_file(p):
    check(p.is_file() and not p.is_symlink(), "not a regular input")
    return p.read_bytes()


def encode(data):
    return json.dumps(data, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


def digest(data):
    return sha256(data).hexdigest()


def write(path, data):
    with path.open("xb") as stream:
        stream.write(encode(data) + b"\n")
    path.chmod(0o400)


def quotas():
    # 最大余数法。每组的名额只取决于冻结的组大小。
    n = sum(SIZES.values())
    q = {k: v * N // n for k, v in SIZES.items()}
    for k in sorted(SIZES, key=lambda k: (-(SIZES[k]*N % n), k))[:N - sum(q.values())]:
        q[k] += 1
    return q


def identity(entry, group):
    v = entry.get("caseState")
    check(isinstance(v, dict) and v, "missing state")
    state = {k:val for k,val in v.items() if k not in {"id","caseId","createdAt","updatedAt","workflow","conversation"}}
    check(bool(state), "empty clinical input")
    if group in ORIGINAL_DIALOG:
        state["conversation"] = v.get("conversation") or []
    return digest(encode(state))


def cohort(folder, specified=None):
    by_key, inputs, files = {}, {}, {}
    for group, n in SIZES.items():
        data = require_file(folder / (group+".json"))
        files[group] = digest(data)
        rows = json.loads(data)
        check(isinstance(rows,list) and len(rows) == n, "fixed set size mismatch")
        for entry in rows:
            key = entry.get("key")
            check(isinstance(key,str) and key and key not in (".","..") and
                  not re.search(r"[/\\\x00-\x1f]", key), "bad key")
            ident = group+"/"+key
            check(ident not in by_key, "duplicate key")
            by_key[ident] = entry
            inputs[ident] = identity(entry,group)
    if specified is not None:
        choose = specified
        check(isinstance(choose,list) and all(isinstance(k,str) and k in inputs for k in choose),
              "unknown designated sample")
    else:
        choose, seen = [], set()
        # 先处理小组，以免重复输入占掉整个小组的名额。无候选输出、模型得分或阶段状态参与。
        for group, n in sorted(quotas().items(), key=lambda x:(SIZES[x[0]],x[0])):
            for k in sorted((k for k in inputs if k.startswith(group+"/")), key=lambda k:(inputs[k], k)):
                if inputs[k] not in seen:
                    choose.append(k)
                    seen.add(inputs[k])
                    n -= 1
                    if not n:
                        break
            check(n == 0, "insufficient unique input in group")
    check(len(choose) == N and len({inputs[k] for k in choose}) == N, "need thirty distinct inputs")
    selected = {k: inputs[k] for k in choose}
    plan = {"schema":"g4-sample-v1", "method":"designated" if specified is not None else "provisional",
            "sets":files, "identities":selected, "sample30":choose}
    return plan, {k:by_key[k] for k in choose}


def packet(folder, plan, entries, template, repeat_root):
    terms_evidence = runpy.run_path(str(Path(__file__).with_name("cold-terms.py")))["terms_evidence"]
    cold_sessions = set()
    # 不从盲评者手中的表单反取身份。绑定全部首轮与复测的摘要，不能只换掉不理想的一例。
    t = json.loads(require_file(template))
    runs = t["runDigests"]
    check(set(runs) == set(t["available"]) == set(t["blindIds"]), "incomplete manifest")
    stamp = digest(json.dumps(runs, sort_keys=True).encode())
    check(t["candidate"] == stamp, "wrong candidate")
    members, blank = {}, {}
    validate = None
    protocols = set()
    for ident, entry in entries.items():
        group, key = ident.split("/",1)
        data = require_file(folder/group/(key+".r1.json"))
        r = json.loads(data)
        check(r["key"] == key and type(r["run"]) is int and r["run"] == 1 and
              digest(data) == t["available"][ident] == runs[ident]["1"], "wrong first run")
        raw = entry["caseState"]
        inp = r["input"]
        check({k:v for k,v in inp.items() if k!="conversation"} == {k:v for k,v in raw.items() if k!="conversation"}
              and r["sourceConversation"] == (raw.get("conversation") or []), "source does not match plan")
        if group not in ORIGINAL_DIALOG:
            protocols.add(r.get("auditSkipMode", "customer"))
            check("recorded-v1" not in protocols or len(protocols) == 1, "mixed follow-up protocols")
        if group in ORIGINAL_DIALOG:
            check("auditSkipMode" not in r and inp.get("conversation") == (raw.get("conversation") or []), "dialog changed")
        elif r.get("auditSkipMode") == "recorded-v1":
            if raw.get("conversation"):
                check(inp.get("conversation") == raw["conversation"], "recorded dialog changed")
            # 空对话须收到固定跳过句。以下逐次连同 M02 结果验证，包括首轮。
        else:
            check(inp.get("conversation") in ([], [{"role":"user","content":"本次未能确认，请继续现场评估"}]),
                  "unexpected follow-up answer")
        check(len(runs[ident]) >= 2 and set(runs[ident]) == {str(i+1) for i in range(len(runs[ident]))}, "repeat missing")
        sessions = set()
        for n, hashval in runs[ident].items():
            sample = data if n == "1" else require_file(repeat_root/(ident+".r"+n+".json"))
            check(digest(sample)==hashval, "repeat changed")
            trial = json.loads(sample)
            if "auditSkipMode" in r or "auditSkipMode" in trial:
                if validate is None:
                    validate = runpy.run_path(str(Path(__file__).with_name("pair-input.py")))["diagnostic_only"]
                validate(r, trial, False)
            for piece in ("diagnose", "prescribe"):
                stage = trial.get(piece) or {}
                check(stage.get("status") == 200 and stage.get("ended") is True
                      and not stage.get("errors") and not stage.get("reuse")
                      and isinstance(stage.get("structured"), dict) and stage["structured"],
                      "incomplete or reused stage")
            m = trial.get("measurement") or {}
            check(terms_evidence(trial) and m["processSession"] not in cold_sessions, "cold terminology evidence missing")
            cold_sessions.add(m["processSession"])
            session = trial.get("caseId")
            check(trial.get("key")==key and type(trial.get("run")) is int and trial["run"]==int(n)
                  and isinstance(session,str) and session.strip() and session not in sessions
                  and trial.get("sourceConversation")==r["sourceConversation"]
                  and trial.get("input")==inp and m.get("direct") is True and m.get("forceFresh") is True
                  and m.get("pipeline")=="v2" and isinstance(m.get("memoHits"),dict)
                  and all(type(v) is int and v == 0 for v in m["memoHits"].values())
                  and all(m.get(k)==r["measurement"].get(k) and re.fullmatch("[a-f0-9]{64}",m.get(k,""))
                          for k in ("sourceDigest","pipelineDigest")), "repeat does not match")
            sessions.add(session)
        blind = digest(("g4-blind-v1/"+stamp+"/"+digest(data)).encode())
        check(blind == t["blindIds"][ident] and blind not in members, "invalid blind id")
        stage = r.get("diagnose") or {}
        overview = (stage.get("structured") or {}).get("overview") or {}
        check(stage.get("status") == 200 and stage.get("ended") is True and not stage.get("errors")
              and all(isinstance(overview.get(k),str) and overview[k].strip() for k in ("tcmDiseaseName","primarySyndrome")),
              "missing diagnosis")
        patient = {k:v for k,v in (inp.get("patient") or {}).items() if k in ("age","sex","gender","height","weight")}
        record = {k:v for k,v in inp.items() if k in ("chiefComplaint","tongue","pulse","faceNote","vitals",
                  "allergyHistory","medicationHistory","pastHistory","tcmLineagePreference")}
        # 自由文本仍受限。仅在原机使用，不给评审者病例键、来源、标准答案、时间戳或运行标识。
        record["symptoms"] = {k:v for k,v in (inp.get("symptoms") or {}).items()
                              if k not in ("id","caseId","name","patientId","姓名","病历号","电话","身份证号")}
        record["conversation"] = [{"role":m.get("role") or m.get("Role"), "content":m.get("content") or m.get("Content")}
                                  for m in inp.get("conversation") or []]
        members[blind] = {"record":{**record,"patient":patient}, "disease":overview["tcmDiseaseName"],
                          "syndrome":overview["primarySyndrome"]}
        blank[blind] = {"disease":None, "syndrome":None}
    check(len(members)==len(plan["sample30"])==N, "missing members")
    return members, blank


def main():
    os.umask(0o077)
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("action",choices=("plan","packet"))
    p.add_argument("inputs",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("--designated",type=Path,help="已指定的组名/病例键 JSON 数组。未指定则仅生成预选名单")
    p.add_argument("--plan",type=Path)
    p.add_argument("--candidate",type=Path)
    p.add_argument("--template",type=Path)
    p.add_argument("--repeat-root",type=Path)
    a = p.parse_args()
    check(not a.out.exists() and not a.out.is_symlink() and a.out.parent.is_dir(), "output must be new")
    plan, entries = cohort(a.inputs, json.loads(require_file(a.designated)) if a.designated else None)
    if a.action == "packet":
        check(all((a.plan,a.candidate,a.template,a.repeat_root)), "need plan, candidate, template and repeats")
        check(json.loads(require_file(a.plan)) == plan, "plan changed")
        members, blank = packet(a.candidate,plan,entries,a.template,a.repeat_root)
    with tempfile.TemporaryDirectory(dir=a.out.parent) as root:
        dest = Path(root)/"packet"
        dest.mkdir(mode=0o700)
        if a.action == "plan":
            write(dest/"plan.json",plan)
            for group in SIZES:
                rows = [row for k,row in entries.items() if k.startswith(group+"/")]
                if rows:
                    write(dest/(group+".json"),rows)
        else:
            write(dest/"diagnoses.json",members)
            write(dest/"grades.blank.json",blank)
        dest.rename(a.out)
    print(json.dumps({"method":plan["method"],"groups":Counter(k.split("/")[0] for k in entries),
                      "planSha256":digest(encode(plan)+b"\n"),"graded":0}))


if __name__=="__main__":
    try:
        main()
    except (KeyError, TypeError, ValueError, OSError, AttributeError) as exc:
        # 路径、病例键和医学材料不进入普通输出。
        raise SystemExit("G4 cohort failed ("+type(exc).__name__+")") from None
