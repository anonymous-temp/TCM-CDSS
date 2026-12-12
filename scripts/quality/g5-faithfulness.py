#!/usr/bin/env python3
"""G5 忠实度（重做基线，2026-12-12）：交付的叙述句是否就是主生成写的原句。

读 regress-customer-shape 的输出目录（<key>.r1.json）与同目录 trace/（capture-model-calls-als.mjs 截获的每次模型调用）。
主生成：系统提示以「你是中医 CDSS AI Agent」开头的调用（辨证两半、开方一次；修复轮与严格兜底也算，取每阶段最后一次）。
指标：
  - 关键字段与主生成原值是否相同（病名、主证、治则、治法、选方方向、西医名、方名、药味集合、加减条数）；
  - 叙述句覆盖：交付各段落（overview/pathogenesis/therapy/westernDiagnosis/formula/nonPharma/management）里每个分句
    （≥6 个汉字）规范化后是否出现在主生成原文里。不在里面的就是服务端写的或改过的。
用法：python3 g5-faithfulness.py <outDir> [--json out.json] [--examples N] [--raw-trace <baseArmDir/trace>]
  --raw-trace：记忆回放臂的主生成多数命中记忆、不经过网络，本臂 trace 里没有；某阶段本臂没有主生成调用时改用这里（首跑臂）的。
"""
import json, os, re, sys, glob, collections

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

def parse_json(text):
    t = (text or "").strip()
    t = re.sub(r"^```(?:json)?", "", t).strip(); t = re.sub(r"```$", "", t).strip()
    for cand in (t, t[t.find("{"): t.rfind("}") + 1] if "{" in t else ""):
        try:
            return json.loads(cand)
        except Exception:
            continue
    return None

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
SKIP_KEY = re.compile(r"/(?:id|nodeId|evidenceId|code|coding|quote|sourceQuote|patientFact|syndromeEvidence|primarySyndromeBasis|basis|citation|url|excerpt|contractSignature|reviewedPayloadHash|evidenceFingerprint|schemaVersion|stage|resolution|priority|kind|status|source|sourceType|confidence|reasonCode|protocolSource|protocolSourceRefs|triggerSource)(?:/|$)")
SECTIONS = ("overview", "pathogenesis", "therapy", "westernDiagnosis", "formula", "nonPharma", "management", "lineageAdaptation")

def sentences(text):
    for part in re.split(r"[。；;！!？?\n]", text):
        if len(CJK.findall(part)) >= 6:
            yield part

def main_calls(trace_dir, key):
    calls = []
    for f in glob.glob(os.path.join(trace_dir, "*.json")):
        try:
            d = json.load(open(f))
        except Exception:
            continue
        if d.get("key") != key or not str(d.get("sys", "")).startswith("你是中医 CDSS AI Agent"):
            continue
        calls.append(d)
    calls.sort(key=lambda d: d.get("t", 0))
    return calls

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
    for f in sorted(glob.glob(os.path.join(d, "*.r1.json"))):
        out = json.load(open(f)); key = out.get("key"); cases += 1
        calls = main_calls(trace, key)
        for stage in ("diagnose", "prescribe"):
            delivered = ((out.get(stage) or {}).get("structured")) or None
            if not delivered:
                continue
            stage_calls = [c for c in calls if c.get("stage") == stage]
            if not stage_calls and raw_trace:
                stage_calls = [c for c in main_calls(raw_trace, key) if c.get("stage") == stage]
            raws = [parse_json(c.get("content")) for c in stage_calls]
            raws = [r for r in raws if isinstance(r, dict)]
            raw_text = norm("\n".join(v for r in raws for _, v in strings(r)))
            # 关键字段：与主生成原值比（辨证取两半合并；开方取最后一次主生成）
            merged = {}
            for r in raws:
                for k, v in r.items():
                    if isinstance(v, dict) and isinstance(merged.get(k), dict):
                        merged[k] = {**merged[k], **v}
                    else:
                        merged[k] = v
            if stage == "prescribe" and raws:
                last = raws[-1]
                merged = {"formula": {"candidates": [last.get("candidate") or (last.get("formula") or {}).get("candidates", [{}])[0] if isinstance(last.get("formula"), dict) else last.get("candidate") or {}],
                                      "modifications": last.get("modifications") or (last.get("formula") or {}).get("modifications") if isinstance(last.get("formula"), dict) else last.get("modifications")}}
            kd, kr = key_fields(delivered), key_fields(merged)
            for name, value in kd.items():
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
                    hit = norm(s) in raw_text
                    stats[f"{stage}.{section}"]["in_raw" if hit else "not_in_raw"] += 1
                    if not hit and n_examples and len(examples[f"{stage}.{section}"]) < n_examples:
                        examples[f"{stage}.{section}"].append(f"{key}: {s[:80]}")
    summary = {
        "cases": cases,
        "sentence_in_raw": {k: {**v, "rate": round(v["in_raw"] / max(1, sum(v.values())), 3)} for k, v in sorted(stats.items())},
        "field_same": {k: {**v, "rate": round(v["same"] / max(1, sum(v.values())), 3)} for k, v in sorted(field_same.items())},
    }
    report[d] = {"summary": summary, "examples": examples}
    print(d)
    print(json.dumps(summary, ensure_ascii=False, indent=1))
    for k, v in examples.items():
        for e in v:
            print("   ", k, e)
if out_json:
    json.dump(report, open(out_json, "w"), ensure_ascii=False, indent=1)
