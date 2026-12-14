"""I9、I25 合成正反例。与配对核验调用同一函数，不需要病例目录。"""
import copy
import json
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
    evidence.append({"stage": "assess", "key": "demo", "sha": "47"*8, "path": "/timelineItems/0",
                     "verdict": "template", "raw": "m05.fixed.timeline/0"})
    counts = {"cases": 1, "missing_main": {}, "sentence_in_raw": {"diagnose.overview": {"in_raw": 1},
              "prescribe.formula": {"in_raw": 1}, "assess.followup": {"template": 1, "in_raw": 1}}}

    def run(rows=evidence, calls=traces, totals=counts):
        return audit["check_sentences"](records, calls, totals, rows)["errors"]

    valid["三阶段含模板"] = run()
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
print(json.dumps({"valid": valid, "invalid": invalid}))
