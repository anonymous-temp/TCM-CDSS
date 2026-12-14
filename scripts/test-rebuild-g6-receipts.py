"""I9、I25 合成正反例。与配对核验调用同一函数，不需要病例目录。"""
import copy
import hashlib
import json
import tempfile
import runpy
import sys
from pathlib import Path


audit = runpy.run_path(str(Path(__file__).parent / "quality/g6-receipts.py"))
mode = sys.argv[1]
valid, invalid = {}, {}
routes = list(audit["ROUTES"])
stage = audit["ROUTES"]


def example():
    traces = {str(i): {"stage": route, "key": "demo", "run": 1, "status": 200, "finishReason": "stop",
                       "processSession":"d"*32, "terminologyCache":"empty-v1", "usage": {"prompt_tokens": 6000}} for i, route in enumerate(routes)}
    requests = [{"stage": v["stage"], "id": k} for k, v in traces.items()]
    record = {"followup": "skip", "measurement": {"traceRequests": requests, "processSession":"d"*32, "processCpuMs": 200,
              "terminologyCache":"empty-v1","stageCpuMs": dict.fromkeys(routes, 40)}}
    return {"demo": record}, traces


def mutate(value, change):
    result = copy.deepcopy(value)
    change(result)
    return result


if mode == "I9":
    records, traces = example()
    evidence = [{"stage": stage_name, "key": "demo", "sha": "13"*8, "path": "/"+field, "verdict": "in_raw",
                 "raw": field, "call": str(routes.index(stage_name))}
                for stage_name, field in [("diagnose", "overview/tcmDiagnosticRationale"),
                                          ("prescribe", "formula/candidates/0/formulaAnalysis"),
                                          ("assess", "content/1")]]
    evidence[-1]["raw"] = "reviewFocus"
    idx = evidence[-1]["call"]
    source = json.dumps({"reviewFocus":"复诊时核对变化"})
    traces[idx].update(sys="你是中医门诊随访方案的撰写者。", t=4, content=source)
    adoption = {"stage":"assess","key":"demo","run":1,"part":"followup","t":5,
                "source":hashlib.sha256(source.encode()).hexdigest()}
    records["demo"]["followups"] = [adoption]
    evidence.append({"stage": "assess", "key": "demo", "sha": "47"*8, "path": "/timelineItems/0",
                     "verdict": "template", "raw": "m05.fixed.timeline/0"})
    counts = {"cases": 1, "missing_main": {}, "sentence_in_raw": {"diagnose.overview": {"in_raw": 1},
              "prescribe.formula": {"in_raw": 1}, "assess.followup": {"template": 1, "in_raw": 1}}}

    def run(rows=evidence, calls=traces, totals=counts):
        return audit["check_sentences"](records, calls, totals, rows)["errors"]

    valid["三阶段含模板"] = run()
    prefetched = mutate(traces, lambda c:c[idx].update(stage="prescribe"))
    valid["随访预取仍计在开方"] = run(calls=prefetched)
    for name, updates in [
            ("伪造预取阶段", {"stage":"diagnose"}), ("另一次回复", {"content":source+" "}),
            ("后到预取", {"t":6}), ("调用不是随访", {"sys":""}), ("跨例预取", {"key":"another"}),
            ("预取非正常结束", {"finishReason":"tool_calls"}), ("预取为重放", {"replay":True}),
            ("预取无时间", {"t":None}), ("调用轮次非法", {"run":True})]:
        invalid[name] = "call" in run(calls=mutate(prefetched, lambda c:c[idx].update(updates)))
    for name, choices in [
            ("采用不唯一", [adoption, adoption]), ("无采用记录", []),
            ("随访异例", [{**adoption,"key":"other"}]), ("随访错阶段", [{**adoption,"stage":"prescribe"}]),
            ("随访错轮次", [{**adoption,"run":2}]), ("无采用时刻", [{**adoption,"t":None}])]:
        stored = mutate(records, lambda r:r["demo"].update(followups=choices))
        invalid[name] = "call" in audit["check_sentences"](stored,prefetched,counts,evidence)["errors"]
    valid["重排行序"] = run(rows=list(reversed(evidence)))
    # 独立列出合法来源和交付路径，不能从被测表生成“正确”样本。
    # 每组的计数由该组实际样本数决定。新增来源未补入样本时单独报覆盖缺口。
    templates = {
        "management": [
            ("collection.policy", "mustCollect/0"),
            ("red.required", "mustCollect/0"),
            ("red.loop", "redFlagLoop"),
            ("red.followup", "followupSafetyNet"),
        ],
        "pathogenesis": [
            ("axis.location", "locationDifferentiation/resolutionReason"),
            ("axis.nature", "natureDifferentiation/resolutionReason"),
            ("red.item", "uncertainties/0/item"),
            ("red.reason", "uncertainties/0/reason"),
        ],
    }
    dx = []
    totals = copy.deepcopy(counts)
    for section, samples in templates.items():
        totals["sentence_in_raw"]["diagnose."+section] = {"template":len(samples)}
        for source, path in samples:
            dx.append(dict(key="demo", stage="diagnose", raw=f"m03.{source}/0", path=f"/{section}/{path}",
                           verdict="template", sha=f"{len(dx):016x}"))
    expected = {row["raw"]:row["path"] for row in dx}
    valid["已登记的每种来源均有独立正例"] = ({} if len(expected) == len(dx) and expected == audit["DIAGNOSIS_TEMPLATES"]
                                         else {"template_coverage": 1})
    richer = evidence + dx
    def verify(rows, replayed=richer, summary=totals):
        return audit["check_sentences"](records,traces,summary,rows,replayed=replayed)["errors"]
    valid["辨证固定句逐条复算"] = verify(list(reversed(richer)))
    for section in templates:
        old = copy.deepcopy(totals)
        old["sentence_in_raw"]["diagnose."+section]["template"] -= 2
        invalid["旧版计数 "+section] = "count" in verify(richer,summary=old)
    for i, sample in enumerate(dx, len(evidence)):
        wrong = copy.deepcopy(richer)
        wrong[i]["path"] += "/1"
        invalid["同一错栏重复复算 "+sample["raw"]] = "template" in verify(wrong,wrong)
        without = richer[:i]+richer[i+1:]
        invalid["漏登记 "+sample["raw"]] = "missing_template" in verify(without)
    shifted = copy.deepcopy(richer)
    location, nature = (next(row for row in shifted if row["raw"] == "m03.axis."+axis+"/0")
                        for axis in ("location","nature"))
    location["path"], nature["path"] = nature["path"], location["path"]
    invalid["病位病性互换且计数相同"] = "template" in verify(shifted,shifted)
    invalid["无独立复算"] = "template" in verify(richer,None)
    invalid["替换摘要且总数不变"] = "replay" in verify(mutate(richer,lambda r:r[0].update(sha="ef"*8)))
    invalid["替换辨证来源"] = "template" in verify(mutate(richer,lambda r:r[-1].update(raw="m03.red.loop/0")))
    invalid["相同数量重复抄录"] = "missing_template" in verify(richer[:-1]+[richer[-2]])
    forged = mutate(richer,lambda r:r[-1].update(path="/management/redFlagLoop"))
    invalid["复算有误也不接收错栏"] = "template" in verify(forged,forged)
    forged = mutate(richer,lambda r:r[-1].update(call="0"))
    invalid["固定句不能挂模型调用"] = "template" in verify(forged,forged)
    for title, change, reason in [
            ("缺一条", lambda r: r.pop(), "count"),
            ("无整阶段来源", lambda r: r.pop(0), "empty_stage"),
            ("重复计入", lambda r: r.append(r[0]), "count"),
            ("空指针", lambda r: r[0].pop("raw"), "pointer"),
            ("跨阶段", lambda r: r[0].update(call=r[1]["call"]), "call"),
            ("错模板", lambda r: r[-1].update(raw="unknown"), "template"),
            ("未归因", lambda r: r[0].update(verdict="partial"), "unattributed"),
            ("错误摘要", lambda r: r[1].update(sha=""), "identity")]:
        invalid[title] = reason in run(rows=mutate(evidence, change))
    for title, change in [("跨病例", {"key": "other"}), ("错误", {"status": 500}),
                          ("截断", {"finishReason":"length"}), ("未完成", {"finishReason":None}),
                          ("重放", {"replay":True})]:
        invalid[title] = "call" in run(calls=mutate(traces, lambda c: c[evidence[0]["call"]].update(change)))

elif mode == "I25":
    records, traces = example()
    def stats(value):
        return {"n": 1, "max": value, "mean": value}
    by_stage = {s: {"network_calls": stats(1), "network_prompt_tokens": stats(6000),
                    "request_process_cpu_ms": stats(40)} for s in stage.values()}
    budget = {"failed": [], "cases": 1, "by_stage": by_stage, "process_sessions":1, "process_session_errors":0}

    def run(inputs=records, calls=traces, totals=budget):
        return audit["check_budget"](inputs, calls, totals)["errors"]

    valid["整例三万输入与二百毫秒"] = run()
    skip = copy.deepcopy(records)
    skip["demo"]["followup"] = "none"
    skip["demo"]["measurement"]["stageCpuMs"].pop("question")
    skip["demo"]["measurement"]["traceRequests"].pop(0)
    valid["原始无追问协议"] = run(skip, {k:v for k,v in traces.items() if k!="0"},
                                    mutate(budget, lambda b:b["by_stage"].pop("question")))
    for title, change, reason in [
            ("缺进程证据", lambda m:m.pop("processSession"), "session"),
            ("缺术语隔离", lambda m:m.pop("terminologyCache"), "terminologyIsolation"),
            ("整例超时", lambda m:m.update(processCpuMs=200.001), "cpu"),
            ("低报总数", lambda m:m.update(processCpuMs=199.999), "cpu"),
            ("阶段漏记", lambda m:m["stageCpuMs"].pop("assess"), "cpu"),
            ("额外回执", lambda m:m["traceRequests"].pop(), "manifest"),
            ("重复登记", lambda m:m["traceRequests"].append(m["traceRequests"][0]), "trace")]:
        invalid[title] = reason in run(inputs=mutate(records, lambda r:change(r["demo"]["measurement"])))
    for title, change, reason in [
            ("跨进程", {"processSession":"f"*32}, "session"),
            ("术语回执缺证", {"terminologyCache":None}, "terminologyReceipt"),
            ("跨病例", {"key":"other"}, "trace"), ("改阶段", {"stage":"assess"}, "trace"),
            ("无输入量", {"usage":{}}, "usage"), ("伪整数", {"usage":{"prompt_tokens":True}}, "usage"),
            ("超一输入", {"usage":{"prompt_tokens":6001}}, "tokens")]:
        invalid[title] = reason in run(calls=mutate(traces, lambda c:c["0"].update(change)))
    invalid["阶段低报"] = "stage_totals" in run(totals=mutate(budget, lambda b:b["by_stage"]["assess"]["network_calls"].update(max=0)))
    invalid["伪进程数"] = "session" in run(totals={**budget,"process_sessions":0})
    invalid["跨例共享进程"] = "session" in run(inputs={**records,"another":records["demo"]})
    invalid["实测报告未过"] = "g7" in run(totals={**budget,"failed":["cold"]})
    for n in (12, 13):
        cases, calls = example()
        for i in range(5,n):
            calls[str(i)] = {**calls["0"],"usage":{"prompt_tokens":1}}
            cases["demo"]["measurement"]["traceRequests"].append({"id":str(i),"stage":"question"})
        calls["0"]["usage"]["prompt_tokens"] -= n-5
        costs = mutate(budget, lambda b:b["by_stage"]["question"].update(network_calls=stats(n-4)))
        errors = run(cases, calls, costs)
        if n == 12:
            valid["十二次边界"] = errors
        else:
            invalid["第十三次"] = set(errors) == {"calls"}
else:
    raise SystemExit(2)


def check_wire():
    # 这里只替换两项外部整组重算，不替换实际文件、逐句和逐调用核验。
    module = runpy.run_path(str(Path(__file__).parent / "quality/g6-fixed-receipts.py"))
    invoke = module["verify"]
    with tempfile.TemporaryDirectory(prefix="g6-synthetic-") as tmp:
        root, folder = (Path(tmp) / side / "c10" for side in ("candidate", "report"))
        (root / "trace").mkdir(parents=True)
        folder.mkdir(parents=True)

        def write(path, obj):
            path.write_text(json.dumps(obj, ensure_ascii=False))

        case = root / "demo.r1.json"
        write(case, dict(key="demo", run=1, **records["demo"]))
        for ident, trace in traces.items():
            write(root / "trace" / (ident + ".json"), trace)
        if mode == "I9":
            (root / "trace/decisions").mkdir()
            write(root / "trace/decisions/followup.json", adoption)
        _, digest, _ = module["snapshot"](root)
        if mode == "I9":
            content = b"".join((json.dumps(row, ensure_ascii=False) + "\n").encode() for row in evidence)
            sha = hashlib.sha256(content).hexdigest()
            fresh = {**counts, "blocking": {}, "evidenceSha256": sha}
            invoke.__globals__["origins_for"] = lambda path: (fresh, evidence, content)
            ledger = folder / "G5-B-sentences.jsonl"
            ledger.write_bytes(content)
            saved = folder / "G5-B.json"
            summary = {str(root): {"summary": fresh}}
            proof = audit["check_sentences"](records, traces, fresh, evidence, replayed=evidence)
            proof["sha256"] = sha
            units = len(evidence)
        else:
            fresh = {**budget, "fixed_set": root.name}
            invoke.__globals__["budget_for"] = lambda path: fresh
            saved = folder / "G7.json"
            summary = {str(root): fresh}
            proof = audit["check_budget"](records, traces, fresh)
            units = len(traces)
        write(saved, summary)
        original = folder / "G6-receipts.json"
        receipt = {"cases": 1, mode: proof}
        write(original, receipt)
        params = (mode, root, folder, 1, digest)
        expected = {"id": mode, "digest": digest, "cases": 1, "units": units}
        valid["本组回执独立重算"] = {} if invoke(*params) == expected else {"aggregate":1}

        def refuse(name, args=params):
            try:
                invoke(*args)
            except (ValueError, OSError, KeyError):
                invalid[name] = True
            else:
                invalid[name] = False

        refuse("错误实测摘要", (*params[:-1], "1" * 64))
        refuse("布尔冒充病例数", (*params[:3], True, digest))
        write(original, {**receipt, "cases":True})
        refuse("布尔冒充报告例数")
        write(original, {**receipt, mode:{**proof, "errors":{"unexpected":1}}})
        refuse("改写原始判定")
        write(original, receipt)
        write(saved, {str(root):{**summary[str(root)], "injected":1}} if mode == "I25" else
              {str(root):{"summary":{**fresh, "cases":True}}})
        refuse("替换同组汇总")
        write(saved, summary)
        if mode == "I9":
            ledger.write_bytes(content + b"\n")
            refuse("仅逐句文件字节不同")
            ledger.write_bytes(content)
            # 同病例同阶段、换成另一进程的同文回包，逐句摘要和原始报告均不会变化。
            ident = evidence[0]["call"]
            call_file = root / "trace" / (ident + ".json")
            write(call_file, {**traces[ident], "processSession":"c"*32})
            refuse("同病例另一次进程的同文回执")
            write(call_file, traces[ident])
            extra = root / "trace" / "undeclared.json"
            write(extra, traces[ident])
            refuse("未在请求清单登记的同病例回执")
            extra.unlink()
            for label, updates in [
                    ("重复声明回执", {"traceRequests":records["demo"]["measurement"]["traceRequests"]*2}),
                    ("遗漏请求清单", {"traceRequests":None}),
                    ("遗漏进程标识", {"processSession":None})]:
                altered = {**records["demo"]["measurement"], **updates}
                write(case, {**records["demo"], "key":"demo", "run":1, "measurement":altered})
                refuse(label, (*params[:-1], module["snapshot"](root)[1]))
            write(case, dict(key="demo", run=1, **records["demo"]))
        if mode == "I25":
            # 摘要也一起换掉，不能只依赖输入摘要发现诊断里的旧缓存命中。
            write(case, dict(key="demo", run=1, **records["demo"],
                             diagnose={"structured":{"terminologyMappings":[{"cache":"hit"}]}}))
            _, modified, _ = module["snapshot"](root)
            refuse("逐次回执为空缓存但辨证复用了术语", (*params[:-1], modified))
            write(case, dict(key="demo", run=1, **records["demo"]))
        case.write_bytes(case.read_bytes() + b" ")
        refuse("替换同名病例的输出")
        write(case, dict(key="demo", run=1, **records["demo"]))
        first = root / "trace/0.json"
        write(first, {**traces["0"], "key":"other"})
        if mode == "I9":
            # 用逐句记录中实际采用的那次调用。
            write(root / "trace" / (evidence[0]["call"] + ".json"),
                  {**traces[evidence[0]["call"]], "key":"other"})
        refuse("混入其他病例回执")
        for ident, trace in traces.items():
            write(root / "trace" / (ident + ".json"), trace)
        first.rename(Path(tmp) / "copy")
        first.symlink_to(Path(tmp) / "copy")
        refuse("回执符号链接")
        first.unlink()
        (Path(tmp) / "copy").rename(first)
        # 独立重算期间同名回执被替换，原报告仍完整，必须拒绝。
        name = "origins_for" if mode == "I9" else "budget_for"
        recheck = invoke.__globals__[name]

        def replace_trace(path):
            first.write_bytes(first.read_bytes() + b" ")
            return recheck(path)
        invoke.__globals__[name] = replace_trace
        refuse("重算期间替换回执")


check_wire()
print(json.dumps({"valid": valid, "invalid": invalid}))
