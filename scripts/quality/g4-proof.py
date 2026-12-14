"""G4 备料和计分共用的独立运行凭证。只处理本机文件，不输出病例和模型正文。"""
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy

HERE = Path(__file__).parent
terms_evidence = runpy.run_path(str(HERE / "cold-terms.py"))["terms_evidence"]
pair = runpy.run_path(str(HERE / "pair-input.py"))
# 《甲方医学验收-原表核对与计分》预选清单。另行指定的名单由调用方从独立档案传摘要。
PLAN_SHA256 = "0c8bc4f2d18fee9a9cf77d3d1164f959372bffcc3db61e1a3b841fe6553d1923"
# 与 g6-fixed-replay.mjs verifiedFixedInputs 的 sha256sum 顺序和输入协议一致。
FIXED_SHA256 = "3d42bdcdb1a9fb95733adf9e839fb5dbc59251177e47d26a9a9aba164d9cbffc"
SIZES = {"d100-customer-shape": 100, "e1026": 11, "e1105": 17, "e1029": 34,
         "real-official-20261208-12": 164, "set-eval": 90, "c10": 10}
ORIGINAL_DIALOG = {"real-official-20261208-12", "e1029"}
STAGES = {"question", "red-flags", "diagnose", "prescribe", "assess"}
N = 30


class Gap(ValueError):
    """只允许常量原因代码进报告。"""


def check(ok, code):
    if not ok:
        raise Gap(code)


def read(path):
    check(path.is_file() and not path.is_symlink(), "regularFile")
    return path.read_bytes()


def encode(data):
    return json.dumps(data, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


def digest(data):
    return sha256(data).hexdigest()


def valid_sha(value):
    return isinstance(value, str) and re.fullmatch("[a-f0-9]{64}", value)


def filename(value):
    return (isinstance(value, str) and value.strip() and value not in (".", "..")
            and not re.search(r"[/\\\x00-\x1f]", value))


def parts(ident):
    fields = ident.split("/")
    check(len(fields) == 2 and all(map(filename, fields)), "caseKey")
    return fields


def identity(entry, group):
    v = entry.get("caseState")
    check(isinstance(v, dict) and v, "missingState")
    state = {k: val for k, val in v.items()
             if k not in {"id", "caseId", "createdAt", "updatedAt", "workflow", "conversation"}}
    check(state, "emptyClinicalInput")
    if group in ORIGINAL_DIALOG:
        state["conversation"] = v.get("conversation") or []
    return digest(encode(state))


def load_plan(path, pin):
    check(path and valid_sha(pin) and digest(data := read(path)) == pin, "planSha256")
    plan = json.loads(data)
    ids = plan["identities"]
    sample = plan["sample30"]
    sets = plan["sets"]
    check(plan.get("schema") == "g4-sample-v1" and plan.get("method") in ("provisional", "designated")
          and isinstance(sample, list) and len(sample) == len(set(sample)) == N
          and isinstance(ids, dict) and set(ids) == set(sample)
          and all(map(valid_sha, ids.values())) and len(set(ids.values())) == N
          and isinstance(sets, dict) and all(map(valid_sha, sets.values()))
          and all(parts(k)[0] in sets for k in sample), "samplePlan")
    if pin == PLAN_SHA256:
        check(set(sets) == set(SIZES) and fixed_digest(sets) == FIXED_SHA256, "fixedInputs")
    return plan


def fixed_digest(sets):
    return digest("".join(f"{sets[group]}  inputs/{group}.json\n" for group in SIZES).encode())


def frozen_states(folder, sets):
    # 不从评分表导入原始材料。集合摘要由已固定的 plan 传递，逐个重算明文。
    check(folder.is_dir() and not folder.is_symlink() and set(sets) == set(SIZES), "fixedInputs")
    states = {}
    for group, size in SIZES.items():
        data = read(folder / (group + ".json"))
        check(digest(data) == sets[group], "fixedInputs")
        rows = json.loads(data)
        check(isinstance(rows, list) and len(rows) == size, "fixedInputs")
        for row in rows:
            key, state = row["key"], row["caseState"]
            check(filename(key) and isinstance(state, dict) and state and (group, key) not in states, "fixedInputs")
            states[group, key] = state
    return states


def check_input(row, ident, plan, states):
    group, key = parts(ident)
    state, history = row["input"], row.get("sourceConversation")
    check(isinstance(state, dict) and isinstance(history, list) and isinstance(state.get("conversation"), list)
          and row.get("effectiveConversationRecorded") is True, "recordedInput")
    if ident in plan["identities"]:
        check(identity({"caseState": state}, group) == plan["identities"][ident], "planInput")
    if states is not None:
        original = states[group, key]
        check(encode(history) == encode(original.get("conversation") or []) and
              encode(state) == encode({**original, "conversation": state["conversation"]}), "fixedRow")
    elif history and row.get("auditSkipMode") == "recorded-v1":
        # 旧预选摘要对有 M02 的组不计原始对话，保留原答时必须回查原表。
        raise Gap("fixedInputs")
    if group in SIZES:
        prefix = f"{state.get('id') or key}-{row['run']}-"
        check(row["caseId"].startswith(prefix) and re.fullmatch("[a-z0-9]+", row["caseId"][len(prefix):]), "caseSession")
        if group in ORIGINAL_DIALOG:
            check(row.get("followup") == "none" and "question" not in row and "auditSkipMode" not in row
                  and encode(state["conversation"]) == encode(history), "sourceConversation")
        else:
            check(pair["recorded_skip"](row, fixed="auditSkipMode" in row), "skipEvidence")


def run_info(row, sessions):
    m = row.get("measurement")
    if not terms_evidence(row) or m["processSession"] in sessions:
        return None
    # 驱动仅在单并发单病例子进程的私有空目录签出 empty-v1；不能跨轮沿用该进程。
    sessions.add(m["processSession"])
    case = row.get("caseId")
    if (not isinstance(case, str) or not case.strip() or not isinstance(row.get("input"), dict) or not row["input"]
            or not valid_sha(m.get("sourceDigest")) or not valid_sha(m.get("pipelineDigest"))
            or m.get("pipeline") != "v2" or m.get("direct") is not True or m.get("forceFresh") is not True
            or not isinstance(m.get("memoHits"), dict)
            or any(type(n) is not int or n != 0 for n in m["memoHits"].values())):
        return None
    for stage in ("question", "redFlags", "diagnose", "prescribe", "assess"):
        output = row.get(stage, {})
        if not isinstance(output, dict) or output.get("reuse"):
            return None
        if stage in ("diagnose", "prescribe") and (
                output.get("status") != 200 or output.get("ended") is not True or output.get("errors")
                or not isinstance(output.get("structured"), dict) or not output["structured"]):
            return None
    return ((m["sourceDigest"], m["pipelineDigest"]), case)


# 取证口径与 G5 相同。系统消息常是通用首行，非严格供应商也可能没有 task。
# 结合阶段、任务名和实际回包区分两半、合并稿及处方主生成。核对、定向修订及补写均不得充数。
MAIN = {"m03_tcm": {"tcm"}, "m03_western": {"western"}, "m03_full": {"tcm", "western"},
        "m04_proposal": {"prescribe"}}
SPECIFIC = {"你是中医CDSS的辨病辨证模块": "m03_tcm", "你是门诊 CDSS 的西医诊断": "m03_western",
            "你为医生写一份候选处方": "m04_proposal"}


def generated(call):
    stage = call["stage"]
    if (stage not in ("diagnose", "prescribe") or call["status"] != 200 or call.get("failed")
            or call.get("finishReason") not in ("stop", "tool_calls")
            or not isinstance(call.get("content"), str) or not call["content"].strip()):
        return set()
    sys = call.get("sys")
    if not isinstance(sys, str):
        return set()
    prompt = next((name for prefix, name in SPECIFIC.items() if sys.startswith(prefix)), None)
    task = (call.get("task") or "").removeprefix("submit_")
    if (task and task not in MAIN) or (task and prompt and task != prompt):
        return set()
    # 显式前缀缓存的 Qwen 消息是内容块数组，采集器 String(array) 只保留对象标记。
    if not (prompt or sys.startswith("你是中医 CDSS AI Agent")
            or (task and sys == "[object Object],[object Object]")):
        return set()
    text = call["content"].strip()
    try:
        result = json.loads(text[text.index("{"):text.rindex("}")+1])
    except ValueError:
        # G5 另用实际解析器核验提前闭合和截断恢复，不能在这里把未识别正文算成成功。
        return set()
    if not isinstance(result, dict):
        return set()
    def obj(name):
        return isinstance(result.get(name), dict) and bool(result[name])
    parts_found = set()
    if stage == "diagnose":
        if obj("overview"):
            parts_found.add("tcm")
        if obj("westernDiagnosis") or obj("management"):
            parts_found.add("western")
    elif obj("candidate"):
        parts_found.add("prescribe")
    limit = MAIN.get(task or prompt)
    return parts_found if not limit else parts_found & limit


def trace_hash(folder, row, seen, need_main):
    measurement = row["measurement"]
    requests = measurement.get("traceRequests")
    check(isinstance(requests, list) and requests, "traceRequests")
    entries, success = [], set()
    directory = folder / "trace"
    check(directory.is_dir() and not directory.is_symlink(), "traceDirectory")
    for item in requests:
        name, stage = item["id"], item["stage"]
        check(filename(name) and stage in STAGES and name not in seen, "traceManifest")
        seen.add(name)
        data = read(directory / (name + ".json"))
        call = json.loads(data)
        check(type(call.get("run")) is int and call["run"] == row["run"] and call.get("key") == row["key"]
              and call.get("stage") == stage and call.get("processSession") == measurement["processSession"]
              and call.get("terminologyCache") == "empty-v1" and call.get("replay", False) is False
              and isinstance(call.get("model"), str) and call["model"].strip()
              and type(call.get("status")) is int and type(call.get("failed", False)) is bool, "traceBinding")
        # 辅助调用或被重试的首稿可以失败，但必须有真实回执，且不能代替成功的主生成。
        success.update(generated(call))
        entries.append((name, stage, digest(data)))
    if need_main:
        check(success == {"tcm", "western", "prescribe"}, "mainCalls")
    return digest(encode(entries))


def verify(roots, repeats, digests, plan, inputs):
    """核对全部归档文件和请求清单；预选项及其他实际复测项逐轮要求主生成。"""
    sample = set(plan["sample30"])
    check(sample <= digests.keys(), "planMembers")
    states = frozen_states(inputs, plan["sets"]) if inputs is not None else None
    manifests, files, proofs = {}, {}, {}
    sessions, profiles, protocols = set(), set(), set()
    for ident, runs in digests.items():
        group, key = parts(ident)
        check(group in roots and group in plan["sets"], "planGroup")
        check(set(runs) == {str(i+1) for i in range(len(runs))} and runs, "runNumbers")
        if ident in sample:
            check(len(runs) >= 2, "repeatMismatch")
        first, case_ids = None, set()
        proofs[ident] = {}
        for n in sorted(runs, key=int):
            base = roots[group] if n == "1" or repeats is None else repeats/group
            check(base.is_dir() and not base.is_symlink(), "runDirectory")
            name = f"{key}.r{n}.json"
            data = read(base / name)
            files.setdefault(base, set()).add(name)
            check(digest(data) == runs[n], "runDigest")
            row = json.loads(data)
            check(row["key"] == key and type(row["run"]) is int and row["run"] == int(n), "runIdentity")
            info = run_info(row, sessions)
            check(info and info[1] not in case_ids, "coldSession")
            case_ids.add(info[1])
            profiles.add(info[0])
            check(len(profiles) == 1, "candidateRuns")
            check_input(row, ident, plan, states)
            if group in SIZES:
                m = row["measurement"]
                check(all(type(m.get(k)) is int and m[k] == 1 for k in ("concurrency", "shards")), "coldSession")
                if group not in ORIGINAL_DIALOG:
                    protocols.add(row.get("auditSkipMode", "customer"))
                    check(len(protocols) == 1, "skipProtocol")
            first = first or row
            try:
                pair["diagnostic_only"](first, row, False)
            except ValueError:
                raise Gap("repeatInput") from None
            proofs[ident][n] = trace_hash(base, row, manifests.setdefault(base, set()),
                                          ident in sample or len(runs) > 1)
    for folder, names in manifests.items():
        check({p.stem for p in (folder/"trace").glob("*.json")} == names, "traceExtra")
        check({p.name for p in folder.glob("*.r*.json") if re.search(r"\.r\d+\.json$", p.name)}
              == files[folder], "runExtra")
    return digest(encode(proofs))


def stamp(digests, plan_sha, trace_sha):
    if not plan_sha or not trace_sha:
        # 旧档仍可计算旧摘要并看分，缺预选或复测凭证不得通过。
        return digest(json.dumps(digests, sort_keys=True).encode())
    return digest(encode({"runDigests": digests, "planSha256": plan_sha, "traceSha256": trace_sha}))
