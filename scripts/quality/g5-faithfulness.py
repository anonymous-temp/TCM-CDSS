#!/usr/bin/env python3
"""G5 忠实度（重做基线，2026-12-12）：交付的叙述句是否就是主生成写的原句。

读 regress-customer-shape 的输出目录（<key>.r1.json）与同目录 trace/（capture-model-calls-als.mjs 截获的每次模型调用）。
辨证两半、开方主生成和模型复核分别归属。重写按实际取舍摘要关联；只有采纳的字段可以作为新证据。
指标：
  - 关键字段与主生成原值是否相同（病名、主证、治则、治法、选方方向、西医名、方名、药味集合、加减条数）；
  - 叙述句覆盖：交付各段落（overview/pathogenesis/therapy/westernDiagnosis/formula/nonPharma/management）里每个分句
    （≥6 个汉字）规范化后是否出现在主生成原文里。不在里面的就是服务端写的或改过的。
用法：python3 g5-faithfulness.py <outDir> [--json out.json] [--examples N] [--raw-trace <baseArmDir/trace>]
  --raw-trace：记忆回放臂的主生成多数命中记忆、不经过网络，本臂 trace 里没有；某阶段本臂没有主生成调用时改用这里（首跑臂）的。
"""
import json, os, re, sys, glob, collections, subprocess, hashlib

args = [a for a in sys.argv[1:]]
out_json = args[args.index("--json") + 1] if "--json" in args else None
n_examples = int(args[args.index("--examples") + 1]) if "--examples" in args else 0
raw_trace = args[args.index("--raw-trace") + 1] if "--raw-trace" in args else None
dirs = [a for i, a in enumerate(args) if not a.startswith("--") and (i == 0 or args[i - 1] not in ("--json", "--examples", "--raw-trace"))]

CJK = re.compile(r"[一-鿿]")
def norm(s):
    s = re.sub(r"\s+", "", str(s))
    s = s.translate(str.maketrans({"，": ",", "；": ";", "：": ":", "（": "(", "）": ")", "“": "", "”": "", "「": "", "」": "", "‘": "", "’": "", '"': "", "、": ","}))
    return s

def strings(value, path=""):
    if isinstance(value, str):
        yield path, value
    elif isinstance(value, dict):
        for k, v in value.items():
            yield from strings(v, f"{path}/{k}")
    elif isinstance(value, list):
        for i, v in enumerate(value):
            yield from strings(v, f"{path}/{i}")

# 模型写的叙述字段（pipeline-map「Ownership boundaries」：其余是服务端字段或病历引文）。开方阶段的辨证各段继承自签名的辨证，只在辨证阶段比。
MODEL_NARRATIVE = {
    "diagnose": re.compile(r"^/(?:overview/(?:tcmDiseaseRationale|tcmDiagnosticRationale|overallPathogenesis|recommendedFormulaDirection|(?:tcmDifferentials|tcmDiseaseDifferentials)/\d+/(?:reason|distinguishingPoints|typicalManifestation|nextCheck))"
                           r"|pathogenesis/(?:summary|chain/\d+/(?:pathogenesis|therapyDirection)|symptomClusters/\d+/mechanism|uncertainties/\d+/(?:item|reason)|natureDifferentiation/resolutionReason)"
                           r"|therapy/(?:overallPrinciple|overallMethod)"
                           r"|westernDiagnosis/(?:primary/clinicalRationale|primary/supportingFacts/\d+|differentials/\d+/(?:reason|distinguishingPoints|nextCheck))"
                           r"|management/(?:followupSafetyNet|redFlagLoop|mustCollect/\d+)"
                           r"|lineageAdaptation/(?:applicabilityReason|influencedDecisions/\d+/detail))$"),
    "prescribe": re.compile(r"^/(?:formula/(?:candidates/\d+/(?:formulaAnalysis|herbs/\d+/function)|modifications/\d+/(?:reason|trigger|targetPathogenesis)|patentAndWestern/\d+/(?:correspondingProblem|relationship))"
                            r"|nonPharma/(?:diet|lifestyle|emotion|exercise|precautions/\d+))$"),
}
def sentences(text):
    for part in re.split(r"[。；;！!？?\n]", text):
        if len(CJK.findall(part)) >= 6:
            yield part

def sha(text):
    return hashlib.sha256(text.encode()).hexdigest()

def review_followup(out, calls, stats, missing):
    stage = out.get("assess") or {}
    text = stage.get("content")
    receipts = [c for c in calls if c.get("part")=="followup" and c.get("decision")]
    if (stage.get("status")!=200 or stage.get("ended") is not True or stage.get("errors")
            or not isinstance(text,str) or not text.strip() or len(receipts)!=1
            or receipts[0]["digest"] != sha(text)):
        missing["assess.delivery"] += 1
        return
    receipt = receipts[0]
    templates = receipt.get("sentences")
    if ("source" not in receipt or not isinstance(templates,list) or not templates
            or not all(isinstance(s,str) and re.fullmatch(r"[0-9a-f]{64}",s) for s in templates)):
        missing["assess.template"] += 1
        return
    source = receipt["source"]
    raw = []
    if source is not None:
        chosen = next((c for c in calls if c.get("part")=="authored" and c["digest"]==source
                       and c["t"]<=receipt["t"]),None)
        if not chosen:
            missing["assess.source"] += 1
            return
        raw = [norm(v) for _,v in strings(chosen["value"])]
    fixed = collections.Counter(templates)
    seen = 0
    for sentence in sentences(re.sub(r"<!--[\s\S]*?-->", "", text)):
        seen += 1
        token = sha(sentence.strip())
        if fixed[token]:
            fixed[token] -= 1
            stats["assess.followup"]["template"] += 1
            continue
        # Markdown 标题不属于模型回复，核对后面实际交付的文字。
        phrase = norm(re.sub(r"^\s*\*\*[^*]+\*\*\s*[：:]?\s*", "", sentence))
        matched = phrase and any(phrase in field for field in raw)
        stats["assess.followup"]["in_raw" if matched else "not_in_raw"] += 1
    if not seen:
        missing["assess.empty"] += 1

def review_deletions(delivered, merged, missing):
    formula = delivered.get("formula") or {}
    ledger = formula.get("modificationReview")
    rows = formula.get("modifications") or []
    original = merged.get("modifications") or (merged.get("formula") or {}).get("modifications") or []
    if not rows and not original and ledger is None:
        return
    if not isinstance(ledger,dict):
        missing["prescribe.deletionLedger"] += 1
        return
    submitted, retained, dropped = (ledger.get(k) for k in ("submittedCount","retainedCount","droppedCount"))
    reasons = ledger.get("droppedReasons")
    if (any(type(v) is not int or v<0 for v in [submitted,retained,dropped])
            or submitted!=retained+dropped or retained!=len(rows) or submitted<len(original)
            or not isinstance(reasons,list) or any(not isinstance(r,dict)
                or type(r.get("count")) is not int or r["count"]<=0
                or not str(r.get("code") or "").strip() or not str(r.get("message") or "").strip() for r in reasons)
            or sum(r["count"] for r in reasons)!=dropped):
        missing["prescribe.deletionLedger"] += 1

def index_trace(trace_dir):
    # 每个目录只读一遍，避免 164 份病历重复解析数千条 trace。
    calls = collections.defaultdict(list)
    entries = []
    patches = {}
    for f in sorted(glob.glob(os.path.join(trace_dir, "*.json"))):
        d = json.load(open(f))
        if (d.get("run")==1 and d.get("status")==200 and not d.get("failed")
                and str(d.get("sys","")).startswith("你是中医门诊随访方案的撰写者")
                and d.get("finishReason")=="stop" and isinstance(d.get("content"),str)):
            try:
                raw = d["content"]
                authored = json.loads(re.sub(r"^```(?:json)?\s*|\s*```$", "", raw.strip()))
                if isinstance(authored,dict):
                    calls[d["key"]].append({**d,"stage":"assess","part":"authored","digest":sha(raw),"value":authored})
            except ValueError:
                pass
            continue
        if d.get("run") != 1 or d.get("status") != 200 or d.get("failed") or d.get("stage") not in ("diagnose","prescribe"):
            continue
        prompt = str(d.get("sys", ""))
        if (prompt.startswith("你是中医CDSS辨病辨证结果的修订器") and d.get("stage")=="diagnose"
                and d.get("finishReason")=="stop" and isinstance(d.get("content"),str)):
            patches[d["key"],sha(d["content"])] = d
            continue
        revision = prompt.startswith("你在修一份中药候选处方")
        if revision or prompt.startswith(("你是中医 CDSS AI Agent", "你是中医CDSS的辨病辨证模块", "你是门诊 CDSS 的西医诊断", "你为医生写一份候选处方")):
            entries.append({**d, "revision":revision, "v2":not prompt.startswith("你是中医 CDSS AI Agent")})
    if entries:
        inputs = [{k:d[k] for k in ("stage","content","revision","finishReason") if k in d} for d in entries]
        parsed = json.loads(subprocess.check_output(["node", os.path.join(os.path.dirname(__file__), "g5-parse.mjs")],
                                                   input=json.dumps(inputs, ensure_ascii=False).encode()))
        if len(parsed) != len(entries):
            raise ValueError("incomplete G5 parse")
        for d, result in zip(entries, parsed):
            if result is not None:
                calls[d["key"]].append({**d, **result})
    pending = []
    for f in sorted(glob.glob(os.path.join(trace_dir, "decisions", "*.json"))):
        d = json.load(open(f))
        stage = {"tcm":"diagnose","western":"diagnose","revision":"prescribe","followup":"assess"}.get(d.get("part"))
        if d.get("run") != 1 or not stage or d.get("stage") != stage:
            raise ValueError("invalid G5 decision")
        if d["part"] in ("tcm","western") and d.get("fields"):
            patch = patches.get((d["key"],d.get("source")))
            initial = next((c for c in calls[d["key"]] if c["part"]==d["part"] and not c.get("decision")
                            and c["digest"]==d["digest"] and patch and c["t"]<=patch["t"]<=d["t"]),None)
            if initial:
                pending.append((d,{"stage":"scoped","content":patch["content"],"base":initial["value"],"fields":d["fields"]}))
        d["decision"] = True
        calls[d["key"]].append(d)
    if pending:
        result = json.loads(subprocess.check_output(["node", os.path.join(os.path.dirname(__file__), "g5-parse.mjs")],
                            input=json.dumps([request for _,request in pending], ensure_ascii=False).encode()))
        for (receipt,_), merged in zip(pending,result,strict=True):
            receipt["merged"] = merged
    for rows in calls.values():
        rows.sort(key=lambda d: d.get("t", 0))
    return calls

def selected_calls(entries, missing):
    rows = [d for d in entries if not d.get("decision")]
    receipts = [d for d in entries if d.get("decision")]
    revisions = []
    for receipt in receipts:
        part = receipt["part"]
        matching = [d for d in rows if d["part"] == part and d["t"] <= receipt["t"]]
        selected = [d for d in matching if d["digest"] == receipt["digest"]]
        if not selected:
            missing["unmatched." + part] += 1
            continue
        if part == "revision":
            fields = receipt.get("fields")
            if not fields or not set(fields) <= {"modifications","formulaAnalysis","precautions"}:
                raise ValueError("invalid revision fields")
            revisions.append((selected[-1]["value"], fields))
        else:
            rows = [d for d in rows if d not in matching or d is selected[-1]]
            if receipt.get("fields"):
                if not receipt.get("merged"):
                    missing["unmatched.scoped."+part] += 1
                else:
                    selected[-1]["value"] = receipt["merged"]
    # 同一半有两份不同的有效候选时，缺少取舍记录就不能证明哪一份被采纳。
    for part in ("tcm","western"):
        if len({d["digest"] for d in rows if d["part"] == part and d["v2"]}) > 1:
            missing["ambiguous." + part] += 1
    return [d["value"] for d in rows if d["part"] != "revision"], revisions

def key_fields(payload):
    o = payload.get("overview") or {}
    t = payload.get("therapy") or {}
    w = ((payload.get("westernDiagnosis") or {}).get("primary") or {})
    f = payload.get("formula") or {}
    cand = (f.get("candidates") or [{}])[0] if isinstance(f, dict) else {}
    herbs = sorted(h.get("name", "") for h in (cand.get("herbs") or []) if isinstance(h, dict))
    return {
        "disease": o.get("tcmDiseaseName"), "syndrome": o.get("primarySyndrome"),
        "secondary": json.dumps(o.get("secondarySyndromes") or [], ensure_ascii=False),
        "principle": t.get("overallPrinciple"), "method": t.get("overallMethod"),
        "direction": o.get("recommendedFormulaDirection"), "western": w.get("name"),
        "formulaName": cand.get("name"), "herbs": "、".join(herbs) if herbs else None,
        "modifications": len(f.get("modifications") or []) if isinstance(f, dict) else None,
    }

report = {}
for d in dirs:
    trace = os.path.join(d, "trace")
    stats = collections.defaultdict(lambda: collections.Counter())
    field_same = collections.defaultdict(lambda: collections.Counter())
    examples = collections.defaultdict(list)
    cases = 0
    primary = index_trace(trace)
    recovered = [call for rows in primary.values() for call in rows if call.get("recovered")]
    fallback = index_trace(raw_trace) if raw_trace else {}
    missing = collections.Counter()
    for f in sorted(glob.glob(os.path.join(d, "*.r1.json"))):
        out = json.load(open(f)); key = out.get("key"); cases += 1
        if out.get("run") != 1 or os.path.basename(f) != f"{key}.r1.json":
            raise ValueError("mismatched case identity")
        calls = primary.get(key, [])
        if "--reference" not in args:
            review_followup(out,calls,stats,missing)
        for stage in ("diagnose", "prescribe"):
            delivered = ((out.get(stage) or {}).get("structured")) or None
            if not delivered:
                missing[stage + ".delivery"] += 1
                continue
            stage_calls = [c for c in calls if c.get("stage") == stage]
            if not stage_calls and raw_trace:
                stage_calls = [c for c in fallback.get(key, []) if c.get("stage") == stage]
            raws, revisions = selected_calls(stage_calls, missing)
            if not raws:
                missing[stage] += 1
                continue
            # 关键字段：与主生成原值比（辨证取两半合并；开方取最后一次主生成）
            merged = {}
            for r in raws:
                # 一份新半稿覆盖相应整段，禁止将前稿被删字段拼回。
                if stage == "prescribe" and ("candidate" in r or "formula" in r):
                    merged.clear()
                merged.update(r)
            # 分半并行时只有一半命中，另一半缺原文也要报缺，不能以已找到一条代替完整证据。
            if stage == "diagnose":
                for key_name in ("overview", "westernDiagnosis"):
                    if delivered.get(key_name) and not isinstance(merged.get(key_name), dict):
                        missing[stage + "." + key_name] += 1
            elif (delivered.get("formula") or {}).get("candidates") and not (
                isinstance(merged.get("candidate"), dict) or
                isinstance(merged.get("formula"), dict) and merged["formula"].get("candidates")
            ):
                missing["prescribe.candidate"] += 1
            # 只认最后的原值。被修复轮否决的原句不算命中。候选方局部补写不覆盖其他段。
            for revision, fields in revisions:
                if "formulaAnalysis" in fields and isinstance(revision.get("formulaAnalysis"), str):
                    candidate = merged.get("candidate") or ((merged.get("formula") or {}).get("candidates") or [{}])[0]
                    candidate["formulaAnalysis"] = revision["formulaAnalysis"]
                if "precautions" in fields and isinstance(revision.get("precautions"), list):
                    merged["nonPharma"] = {**(merged.get("nonPharma") or {}), "precautions":revision["precautions"]}
                # 删除编号属于编译后的工作副本，不能用它在原始药味清单上按下标删除。
            raw_text = [norm(v) for _, v in strings(merged)]
            if stage == "prescribe":
                if "--reference" not in args:
                    review_deletions(delivered,merged,missing)
                formula = merged.get("formula") if isinstance(merged.get("formula"), dict) else {}
                merged = {"formula": {"candidates": [merged.get("candidate") or (formula.get("candidates") or [{}])[0]],
                                      "modifications": merged.get("modifications", formula.get("modifications"))}}
            kd, kr = key_fields(delivered), key_fields(merged)
            for name, value in kd.items():
                if (name in ("formulaName","herbs","modifications")) != (stage == "prescribe"):
                    continue
                if value is None or kr.get(name) is None:
                    continue
                same = norm(value) == norm(kr[name])
                field_same[f"{stage}.{name}"]["same" if same else "changed"] += 1
                if not same and len(examples[f"{stage}.{name}"]) < n_examples:
                    examples[f"{stage}.{name}"].append(f"{key}: {kr[name]} → {value}")
            for path, value in strings(delivered):
                section = path.split("/")[1] if path.count("/") >= 1 else ""
                if not MODEL_NARRATIVE[stage].match(path):
                    continue
                for s in sentences(value):
                    normalized = norm(s)
                    hit = any(normalized in item for item in raw_text)
                    stats[f"{stage}.{section}"]["in_raw" if hit else "not_in_raw"] += 1
                    if not hit and n_examples and len(examples[f"{stage}.{section}"]) < n_examples:
                        examples[f"{stage}.{section}"].append(f"{key}: {s[:80]}")
    summary = {
        "cases": cases, "missing_main": dict(missing),
        "sentence_in_raw": {k: {**v, "rate": round(v["in_raw"] / max(1, v["in_raw"]+v["not_in_raw"]), 3)} for k, v in sorted(stats.items())},
        "field_same": {k: {**v, "rate": round(v["same"] / max(1, sum(v.values())), 3)} for k, v in sorted(field_same.items())},
    }
    summary["recovered_m04_calls"] = len(recovered)
    summary["recovered_missing_finish_reason"] = sum("finishReason" not in call for call in recovered)
    report[d] = {"summary": summary, "examples": examples}
    print(d)
    print(json.dumps(summary, ensure_ascii=False, indent=1))
    for k, v in examples.items():
        for e in v:
            print("   ", k, e)
if out_json:
    json.dump(report, open(out_json, "w"), ensure_ascii=False, indent=1)

if "--strict" in args and (not report or any(not v["summary"]["cases"] or v["summary"]["missing_main"]
                                              or v["summary"]["recovered_missing_finish_reason"] for v in report.values())):
    sys.exit(1)
