#!/usr/bin/env python3
"""只用固定输入选取一致性复测样本。解盲映射与医学组空白表分开保管。"""
import argparse
from collections import Counter
import json
import os
from pathlib import Path
import runpy
import tempfile

proof = runpy.run_path(str(Path(__file__).with_name("g4-proof.py")))
SIZES, N = proof["SIZES"], proof["N"]
check, require_file = proof["check"], proof["read"]
encode, digest, identity = proof["encode"], proof["digest"], proof["identity"]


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


def cohort(folder, specified=None):
    by_key, inputs, files = {}, {}, {}
    for group, n in SIZES.items():
        data = require_file(folder / (group+".json"))
        files[group] = digest(data)
        rows = json.loads(data)
        check(isinstance(rows,list) and len(rows) == n, "fixed set size mismatch")
        for entry in rows:
            key = entry.get("key")
            check(proof["filename"](key), "bad key")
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


def packet(folder, plan, entries, template, repeat_root, inputs, plan_sha):
    # 逐件从归档重建凭证，不采信计分模板里的自报结果。
    t = json.loads(require_file(template))
    runs = t["runDigests"]
    check(set(runs) == set(t["available"]) == set(t["blindIds"]), "incomplete manifest")
    check(t["planSha256"] == plan_sha and t["sample30"] == plan["sample30"]
          and t["planMethod"] == plan["method"], "plan changed")
    roots = {group:folder/group for group in SIZES}
    trace_sha = proof["verify"](roots, repeat_root, runs, plan, inputs)
    stamp = proof["stamp"](runs, plan_sha, trace_sha)
    check(t["traceSha256"] == trace_sha and t["candidate"] == stamp, "wrong candidate")
    members, blank = {}, {}
    for ident in entries:
        group, key = proof["parts"](ident)
        data = require_file(folder/group/(key+".r1.json"))
        check(digest(data) == t["available"][ident] == runs[ident]["1"], "wrong first run")
        r = json.loads(data)
        inp = r["input"]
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
    p.add_argument("--plan-sha256",default=proof["PLAN_SHA256"],help="预先冻结的计划摘要，不从评分表读取")
    p.add_argument("--candidate",type=Path)
    p.add_argument("--template",type=Path)
    p.add_argument("--repeat-root",type=Path)
    a = p.parse_args()
    check(not a.out.exists() and not a.out.is_symlink() and a.out.parent.is_dir(), "output must be new")
    plan, entries = cohort(a.inputs, json.loads(require_file(a.designated)) if a.designated else None)
    if a.action == "packet":
        check(all((a.plan,a.candidate,a.template,a.repeat_root)), "need plan, candidate, template and repeats")
        check(proof["load_plan"](a.plan,a.plan_sha256) == plan, "plan changed")
        members, blank = packet(a.candidate,plan,entries,a.template,a.repeat_root,a.inputs,a.plan_sha256)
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
