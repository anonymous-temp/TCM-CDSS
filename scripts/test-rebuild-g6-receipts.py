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
                       "usage": {"prompt_tokens": 6000}} for i, route in enumerate(routes)}
    requests = [{"stage": v["stage"], "id": k} for k, v in traces.items()]
    record = {"followup": "skip", "measurement": {"traceRequests": requests, "processCpuMs": 200,
              "stageCpuMs": dict.fromkeys(routes, 40)}}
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
    budget = {"failed": [], "cases": 1, "by_stage": by_stage}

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
            ("整例超时", lambda m:m.update(processCpuMs=200.001), "cpu"),
            ("低报总数", lambda m:m.update(processCpuMs=199.999), "cpu"),
            ("阶段漏记", lambda m:m["stageCpuMs"].pop("assess"), "cpu"),
            ("额外回执", lambda m:m["traceRequests"].pop(), "manifest"),
            ("重复登记", lambda m:m["traceRequests"].append(m["traceRequests"][0]), "trace")]:
        invalid[title] = reason in run(inputs=mutate(records, lambda r:change(r["demo"]["measurement"])))
    for title, change, reason in [
            ("跨病例", {"key":"other"}, "trace"), ("改阶段", {"stage":"assess"}, "trace"),
            ("无输入量", {"usage":{}}, "usage"), ("伪整数", {"usage":{"prompt_tokens":True}}, "usage"),
            ("超一输入", {"usage":{"prompt_tokens":6001}}, "tokens")]:
        invalid[title] = reason in run(calls=mutate(traces, lambda c:c["0"].update(change)))
    invalid["阶段低报"] = "stage_totals" in run(totals=mutate(budget, lambda b:b["by_stage"]["assess"]["network_calls"].update(max=0)))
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
