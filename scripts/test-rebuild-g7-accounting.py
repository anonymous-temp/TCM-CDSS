#!/usr/bin/env python3
"""只用合成回执运行 G7 CLI，核对分账、阶段累计、CPU 证据及原有门槛。"""
import contextlib
import io
import json
from pathlib import Path
import runpy
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
BUDGET = ROOT / "scripts/quality/g7-budget.py"
ROUTES = {"question": "question", "red-flags": "redFlags", "diagnose": "diagnose",
          "prescribe": "prescribe", "assess": "assess"}
MARKER = "合成不可回显串"
checks = 0


def check(ok, label):
    global checks
    if not ok:
        raise AssertionError(label)
    checks += 1


def first_line(module, name):
    # 从实际 system 常量取首行，避免夹具和分类器同时认错生产前缀。
    source = (ROOT / f"src/lib/m04-modification-{module}.server.ts").read_text()
    line = source.split(f"const {name} = [\n", 1)[1].splitlines()[0]
    return json.loads(line.strip().removesuffix(","))


AUTHOR = first_line("authoring", "AUTHOR_SYSTEM")
TOP_UP = first_line("fit", "TOP_UP_SYSTEM")
STANDBY = first_line("fit", "STANDBY_TOP_UP_SYSTEM")
COMMON = "你是中医主治医师。证型、治法、方药已定，现在"
TCM = "你是中医CDSS的辨病辨证模块，结论供医生参考。"
WEST = "你是门诊 CDSS 的西医诊断与临床管理模块，结论仅供医生参考。"
RX = "你为医生写一份候选处方（医生可采纳、修改或放弃）。"
BASE = [
    ("question", "你是中医 CDSS AI Agent，请用中文输出结构化、可读的临床辅助决策内容。", 1000),
    ("diagnose", TCM, 6000), ("diagnose", WEST, 5000), ("prescribe", RX, 7000),
]
ROWS = BASE + [
    ("prescribe", AUTHOR, 101), ("prescribe", TOP_UP, 102), ("prescribe", STANDBY, 103),
    ("prescribe", COMMON + "试写随证加减。\n" + TOP_UP, 104),
    ("prescribe", "无关系统指令\n" + AUTHOR, 105),
    ("prescribe", "你是中医主治医师，逐行核对随证加减。", 106),
    ("prescribe", "你是中医主治医师。审方医生认为下面这条随证加减有明确的错误", 107),
    ("prescribe", "你是中医门诊随访方案的撰写者。", 108),
]


def sample(rows, key="a", skip_question=False):
    routes = {k: v for k, v in ROUTES.items() if k != "question" or not skip_question}
    session = f"{int(key, 16):032x}"
    meta = {"processSession": session, "terminologyCache": "empty-v1"}
    m = dict(meta, direct=True, forceFresh=True, concurrency=1, shards=1, memoHits={},
             cpuBoundary="response-headers-v1", processCpuMs=200,
             stageCpuMs={k: 30 for k in routes}, traceRequests=[])
    row = dict(key=key, run=1, followup="none" if skip_question else "skip", measurement=m)
    for stage in routes.values():
        row[stage] = dict(status=200, ended=True, ms=7000)
    traces = []
    for i, (stage, prompt, n) in enumerate(rows):
        m["traceRequests"].append({"id": f"{key}-{i}", "stage": stage})
        traces.append(dict(meta, key=key, run=1, stage=stage, task=None, status=200,
                           sys=(prompt + "\n" + MARKER)[:160], usage={"prompt_tokens": n},
                           stageCpuToHeadersUs=20000 - 1000*i, ms=100 + i))
    return row, traces


def timed(key="a", skip_question=False):
    row, traces = sample(BASE[1:] if skip_question else BASE, key, skip_question)
    m = row["measurement"]
    starts = {route: i*31000+1000 for i, route in enumerate(m["stageCpuMs"])}
    m.update(cpuBoundary="case-windows-v2",
             cpuTimeline={"requestCount": len(traces),
                          "windows": [dict(stage=s, startUs=a, endUs=a+30000) for s, a in starts.items()],
                          "flushStartUs": 180000, "flushEndUs": 198000, "totalUs": 200000})
    for i, call in enumerate(traces):
        a = starts[call["stage"]]
        call["caseCpu"] = dict(id=m["traceRequests"][i]["id"], requestStartUs=a,
                               dispatchUs=a+4000+i, headersUs=a+call["stageCpuToHeadersUs"],
                               receiptUs=a+28000)
    return row, traces


def run(*samples, failures=(), fixed=None):
    # 自清理，单进程，运行真实 --strict 入口。
    with tempfile.TemporaryDirectory(prefix=".g7-accounting-") as tmp:
        arm = Path(tmp) / (fixed or "synthetic")
        (arm / "trace").mkdir(parents=True)
        for row, traces in samples:
            (arm / (row["key"] + ".r1.json")).write_text(json.dumps(row))
            for i, trace in enumerate(traces):
                (arm / "trace" / f'{row["key"]}-{i}.json').write_text(json.dumps(trace))
        old_args, stdout, code = sys.argv, io.StringIO(), 0
        sys.argv = [str(BUDGET), str(arm), "--strict"]
        if fixed:
            sys.argv += ["--fixed-set", fixed]
        try:
            with contextlib.redirect_stdout(stdout):
                runpy.run_path(str(BUDGET), run_name="__main__")
        except SystemExit as exc:
            code = exc.code
        finally:
            sys.argv = old_args
        result = json.loads(stdout.getvalue())[str(arm)]
    check(MARKER not in stdout.getvalue(), "不能输出 system 内容")
    check(code == int(bool(failures)), f"退出码 {code}, {result['failed']}")
    check(set(result["failed"]) == set(failures), f"旧门槛 {result['failed']}, 期望 {failures}")
    for field in ("network_calls", "network_prompt_tokens", "missing_usage"):
        def total(name):
            return sum(cost[field] for cost in result[name].values())
        check(total("task_totals") == total("task_breakdown"), f"粗细分账守恒 {field}")
        check(sum(cost[field] for cost in result["main_by_stage"].values())
              == result["task_totals"]["main"][field], f"主生成守恒 {field}")
    check(result["postprocess_cpu"] == {
        "status": "no_evidence", "reason": "no_finalization_cpu_boundary",
        "observed": 0, "unavailable": len(samples)}, "响应头、请求时延均不能证明收尾 CPU")
    return result


def cost(calls, tokens, missing=0):
    return {"network_calls": calls, "network_prompt_tokens": tokens, "missing_usage": missing}


def test_windows():
    old = run(sample(BASE))["cpu_envelope"]
    check(old["status"] == "no_evidence" and old["legacy"] == old["unavailable"] == 1
          and not old["sums_us"], "旧记录无整例窗口，不能将缺证当作零")
    mixed = run(sample(BASE), timed("b"))["cpu_envelope"]
    check(mixed["status"] == "partial" and mixed["observed"] == mixed["legacy"] == 1,
          "混合版本逐例核算")
    r = run(timed())
    env = r["cpu_envelope"]
    check(env["status"] == "observed" and env["invalid"] == env["unavailable"] == 0, "完整分账")
    check(env["sums_us"] == dict(before_headers=55000, after_headers=35000, unsplit=60000,
                                 outside_requests=30000, trace_flush=18000, after_flush=2000),
          "整例微秒守恒，含阶段间工作、排空和封账")
    by = env["by_stage"]
    check(by["diagnose"] == {"before_headers_us": 18000, "after_headers_us": 12000},
          "第二份先返回，不能按发出顺序或最后响应截短流式核验")
    check(by["redFlags"] == by["assess"] == {"no_call": 1, "unsplit_us": 30000},
          "无模型阶段保留全量")
    check(r["after_first_headers"]["process_ms"]["max"] == 145, "保留原统计观察口径")
    check(sum(run(*(timed(f"{i:x}", True) for i in range(34)), fixed="e1029")
              ["cpu_envelope"]["sums_us"].values()) == 34*200000, "四阶段零丢失")

    row, traces = timed()
    row["measurement"]["cpuTimeline"]["totalUs"] = 201000
    row["measurement"]["processCpuMs"] = 201
    r = run((row, traces), failures=["cpu"])
    check(r["cpu_envelope"]["observed"] == 1 and r["cpu_accounting_errors"] == 0
          and sum(r["cpu_envelope"]["sums_us"].values()) == 201000, "分解不能使 201ms 的病例通过")
    # 归属为开方的预取，在所有响应完成后才补发并在排空中结束。
    row, traces = timed()
    traces[-1]["caseCpu"].update(dispatchUs=183000, headersUs=191000, receiptUs=197000)
    traces[-1]["stageCpuToHeadersUs"] = 191000-traces[-1]["caseCpu"]["requestStartUs"]
    r = run((row, traces))
    by = r["cpu_envelope"]["by_stage"]
    check(by["assess"] == by["prescribe"] == {"cross_window": 1, "unsplit_us": 30000}
          and sum(r["cpu_envelope"]["sums_us"].values()) == 200000
          and r["after_first_headers"]["observed"] == 0, "排空期发出，跨窗不灭失、不重复计")
    row, traces = timed()
    traces[1]["caseCpu"]["receiptUs"] = 122000
    by = run((row, traces))["cpu_envelope"]["by_stage"]
    check(by["prescribe"]["unsplit_us"] == by["diagnose"]["unsplit_us"] == 30000,
          "响应头在原请求内，读流跨窗也不能切掉后续请求的开头")
    for failure in ("reject", "body", "replay", "http"):
        row, traces = timed()
        t = traces[2]
        if failure in {"reject", "replay"}:
            del t["caseCpu"]["headersUs"], t["stageCpuToHeadersUs"]
        t.update(status={"reject": 0, "http": 503}.get(failure, 200),
                 failed=failure in {"reject", "body"}, replay=failure == "replay")
        r = run((row, traces), failures=["coverage"])
        check(r["cpu_envelope"]["by_stage"]["diagnose"] == {"unsuccessful": 1, "unsplit_us": 30000}
              and sum(r["cpu_envelope"]["sums_us"].values()) == 200000, f"整段保留 {failure}")

    def bad(label, mutate, *other):
        row, traces = timed()
        m = row["measurement"]
        mutate(m, m["cpuTimeline"], traces, traces[1]["caseCpu"])
        r = run((row, traces), failures=["cpu", *other])
        env = r["cpu_envelope"]
        check(env["invalid"] == env["unavailable"] == r["cpu_accounting_errors"] == 1 and env["observed"] == 0
              and not env["sums_us"] and env["status"] == "invalid", label)

    bad("删整例计时", lambda m, *_: m.pop("cpuTimeline"))
    bad("伪装旧口径", lambda m, *_: (m.pop("cpuTimeline"), m.update(cpuBoundary="response-headers-v1")))
    bad("删一份采样", lambda m, w, t, p: t[1].pop("caseCpu"))
    bad("删一个请求窗口", lambda m, w, *_: w["windows"].pop())
    bad("重复窗口", lambda m, w, *_: w["windows"][1].update(stage="question"))
    bad("请求互相覆盖", lambda m, w, *_: w["windows"][1].update(startUs=30000, endUs=60000))
    bad("排空抢先", lambda m, w, *_: w.update(flushStartUs=150000))
    bad("排空反向", lambda m, w, *_: w.update(flushEndUs=160000))
    bad("总量失配", lambda m, *_: m.update(processCpuMs=199))
    bad("阶段缩短", lambda m, *_: m["stageCpuMs"].update(diagnose=28))
    bad("删除同阶段回执", lambda m, w, t, p: t.pop(2), "receipts")
    bad("删除回执并同步删清单", lambda m, w, t, p: (t.pop(), m["traceRequests"].pop()), "main")
    bad("错阶段", lambda m, w, t, p: t[1].update(stage="assess"), "receipts")
    bad("调换同阶段回执", lambda m, w, t, p: t.__setitem__(slice(1,3), t[1:3][::-1]))
    bad("伪造时钟起点", lambda m, w, t, p: p.update(requestStartUs=63001))
    bad("按发起顺序逆行", lambda m, w, t, p: p.update(dispatchUs=67003))
    bad("过早发起", lambda m, w, t, p: p.update(dispatchUs=62000))
    bad("收到头晚于副本", lambda m, w, t, p: p.update(receiptUs=p["headersUs"]-1))
    bad("删除早期响应", lambda m, w, t, p: p.pop("headersUs"))
    bad("相对时点错位", lambda m, w, t, p: t[1].update(stageCpuToHeadersUs=12000))
    bad("伪造零时点", lambda m, w, t, p: p.update(receiptUs=False))
    bad("阶段与整例同时损坏按例计一次", lambda m, *_: m.update(processCpuMs=99))
    bad("封账后才收到", lambda m, w, t, p: p.update(receiptUs=198001))
    bad("无响应伪造响应头", lambda m, w, t, p: t[1].update(status=0, failed=True), "coverage")


def test():
    test_windows()
    r = run(sample(ROWS))
    check(r["task_totals"] == {
        "main": cost(4, 19000), "modification": cost(4, 410), "other": cost(1, 105),
        "modification_check": cost(1, 106), "modification_recheck": cost(1, 107),
        "followup": cost(1, 108)}, "原分类、核查、其他任务与补位合计")
    check(r["task_breakdown"] == {
        **{k: v for k, v in r["task_totals"].items() if k != "modification"},
        "modification_author": cost(1, 101), "modification_top_up": cost(1, 102),
        "modification_standby": cost(1, 103), "modification_unknown": cost(1, 104)},
        "专写、补位、备用和未知，不能按正文猜测")
    check(r["logical_calls"]["max"] == 12 and r["network_prompt_tokens"]["max"] == 19836,
          "完整调用和用量")
    check(r["by_stage"]["prescribe"]["network_calls"]["max"] == 9 and
          r["by_stage"]["assess"]["network_calls"]["max"] == 0, "随访预取仍记开方")
    check(r["main_tokens"]["diagnose"]["max"] == 6000, "单次上限不变")
    for name, n in {"question": 1000, "diagnose": 11000, "prescribe": 7000}.items():
        stage = r["main_by_stage"][name]
        check(stage["network_prompt_tokens"] == stage["case_prompt_tokens"]["max"] == n,
              f"{name} 按阶段归并")
        check(stage["cases_over_8000"] == int(n > 8000), f"{name} 逐例累计超额可见")
    for name in ("redFlags", "assess"):
        check(r["main_by_stage"][name]["case_prompt_tokens"] == {"n": 0}, "无主生成不记作零样本")
    # 三个阶段最早的响应头分别位于 20、18、9 ms。
    check(r["after_first_headers"]["process_ms"]["max"] == 153, "保留响应头窗口")
    r = run(sample(BASE), sample([("diagnose", TCM, 3000), ("prescribe", RX, 8000),
                                  ("prescribe", RX, 2000)], "b"))
    check(r["main_by_stage"]["diagnose"]["case_prompt_tokens"]["mean"] == 7000,
          "分半合计后按病例取均值")
    check(r["main_by_stage"]["prescribe"]["case_prompt_tokens"]["max"] == 10000,
          "同阶段重试保留")
    check(r["main_by_stage"]["question"]["cases_with_calls"] == 1, "无主生成病例不冲淡均值")

    s = sample(ROWS)
    s[1][1].pop("usage")
    s[1][5].update(status=503)
    s[1][7]["sys"] = COMMON
    s[1][8]["sys"] = ""
    r = run(s, failures=["coverage"])
    check(r["task_breakdown"]["modification_top_up"] == cost(1, 0, 1), "失败补位不漏记")
    check(r["task_breakdown"]["modification_unknown"] == cost(1, 104), "截断前缀保留未知")
    check(r["task_breakdown"]["other"] == cost(1, 105), "空 system 保留其他")
    check(r["missing_by_reason"] == {"http": 1, "no_usage": 1}, "失败与无用量区分")
    d = r["main_by_stage"]["diagnose"]
    check(d["network_calls"] == 2 and d["missing_usage"] == 1 and d["network_prompt_tokens"] == 5000
          and d["case_prompt_tokens"] == {"n": 0} and d["cases_over_8000"] is None,
          "一半缺用量，已知量保留，整例合计缺证")
    s = sample(ROWS)
    s[1][5]["replay"] = True
    r = run(s, failures=["coverage"])
    check("modification_top_up" not in r["task_breakdown"] and r["network_calls"]["max"] == 11,
          "回放不混入网络分账")
    s = sample(ROWS)
    s[1].pop()
    r = run(s, failures=["receipts"])
    check(r["main_by_stage"]["diagnose"]["case_prompt_tokens"]["n"] == 0, "回执不全无整例合计")
    s = sample(BASE)
    s[1][1]["stage"] = "assess"
    r = run(s, failures=["receipts"])
    check(r["misassigned_receipts"] == 1 and r["main_by_stage"]["assess"]["network_calls"] == 1
          and r["main_by_stage"]["assess"]["case_prompt_tokens"]["n"] == 0, "阶段错配不漏计，不用作合计证据")
    s[1][1]["stage"] = "invalid"
    r = run(s, failures=["receipts", "stages"])
    check(r["unassigned_calls"] == 1 and r["main_by_stage"]["unassigned"]["network_prompt_tokens"] == 6000,
          "无法归入阶段的调用仍全额计入")
    s = sample(BASE)
    s[1][1].pop("stageCpuToHeadersUs")
    check(run(s)["after_first_headers"]["observed"] == 0, "缺计时不推断")
    s = sample(BASE)
    s[0]["measurement"]["cpuBoundary"] = "unsupported"
    check(run(s)["after_first_headers"]["observed"] == 0, "不承认未知计时口径")
    s = sample(BASE)
    s[0]["measurement"]["processCpuMs"] = 201
    check(run(s, failures=["cpu"])["after_first_headers"]["process_ms"]["max"] < 200,
          "响应头后窗口小于 200 也不能通过整例 CPU 超限")
    s = sample(BASE)
    s[0]["diagnose"]["ms"] = 7001
    run(s, failures=["latency"])
    run(sample(ROWS + [("prescribe", COMMON, 1)]), failures=["calls"])
    run(sample(BASE + [("diagnose", TCM, 8001)]), failures=["main"])
    run(sample(BASE + [("prescribe", COMMON, 11000)]))
    run(sample(BASE + [("prescribe", COMMON, 11001)]), failures=["tokens"])
    r = run(*(sample(BASE[1:], f"{i:x}", True) for i in range(34)), fixed="e1029")
    check(list(r["main_by_stage"]) == list(r["by_stage"]) == ["redFlags", "diagnose", "prescribe", "assess"],
          "不追问协议不新增阶段")


if __name__ == "__main__":
    test()
    print(f"G7 accounting passed: {checks} checks")
