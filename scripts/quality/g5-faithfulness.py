#!/usr/bin/env python3
"""G5 忠实度（重做基线，2026-12-12；2026-12-13 收紧）：交付的叙述句是否就是被采用的模型原稿里、同一字段的原句。

读 regress-customer-shape 的输出目录（<key>.r1.json）与同目录 trace/（capture-model-calls-als.mjs 截获的每次模型调用）。
辨证两半、开方主生成和模型复核分别归属。重写按实际取舍摘要关联；只有采纳的字段可以作为新证据。
指标：
  - 关键字段与主生成原值是否相同（病名、主证、治则、治法、选方方向、西医名、方名、药味集合、加减条数）；
    一侧有、一侧没有也算改动。
  - 叙述句归因：交付各段落里每个分句（含汉字、字母或数字即查，不按长短放过）规范化后，必须等于原稿**同一字段**里的一个整句。
    数组行（药味、加减、鉴别、病机链等）还要落在同一行：同行各栏取自同一条原稿行，有药名、证名、病名的按名对行。
    原稿别的字段里有这句（moved）、只是原句的一截或几句拼成（partial）都不算归因，计入 not_in_raw。
    字段间的投影（西医依据一句、病机小结）与服务端固定文字只认 g5-closed-templates.py 里回查过源码的登记项。
  - 定向修订（辨证）：修订稿并回后与底稿逐叶比对，改动必须都落在回执点名的字段之内，且确有改动。
  - 开方修订、删除台账、去药记录、随访回执逐项核对，见各函数。
用法：python3 g5-faithfulness.py <outDir> [--json out.json] [--examples N] [--raw-trace <baseArmDir/trace>] [--reference]
       [--strict] [--evidence out.jsonl] [--require-finish-reason] [--require-prescription-adoption]
  --reference：对照臂（旧管线）。只要求证据齐全，不因改写而失败；不核随访、台账与去药记录。
  --strict：证据缺失即失败。候选臂（不带 --reference）另外在有未归因句、未记账的结论改动时失败；summary.blocking 列出原因。
  --raw-trace：某阶段本臂没有主生成调用时改用这里（首跑臂）的。候选臂用到它即计 foreignTrace，严格模式失败。
  --evidence：逐句证据（病例、字段、句摘要、判定、来源调用与原稿字段），不含正文。
  --require-finish-reason：被采用的调用缺终止原因即失败，正式配对两臂均启用。
  --require-prescription-adoption：候选臂每例开方必须有唯一取舍记录，与本次采集会话和初稿、补丁调用逐一绑定。
    未启用时仍给出 prescription_adoption 的未核验数量和原因，历史单稿只能用于诊断。
"""
import collections
import copy
from pathlib import Path
import hashlib
import importlib.util
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
VALUE_FLAGS = ("--json", "--examples", "--raw-trace", "--evidence")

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
                           r"|pathogenesis/(?:summary|chain/\d+/(?:pathogenesis|therapyDirection)|symptomClusters/\d+/mechanism|uncertainties/\d+/(?:item|reason)|(?:location|nature)Differentiation/resolutionReason)"
                           r"|therapy/(?:overallPrinciple|overallMethod)"
                           r"|westernDiagnosis/(?:primary/clinicalRationale|primary/supportingFacts/\d+|differentials/\d+/(?:reason|distinguishingPoints|nextCheck))"
                           r"|management/(?:followupSafetyNet|redFlagLoop|mustCollect/\d+)"
                           r"|lineageAdaptation/(?:applicabilityReason|influencedDecisions/\d+/detail))$"),
    "prescribe": re.compile(r"^/(?:formula/(?:candidates/\d+/(?:formulaAnalysis|herbs/\d+/function)|modifications/\d+/(?:reason|trigger|targetPathogenesis)|patentAndWestern/\d+/(?:correspondingProblem|relationship))"
                            r"|nonPharma/(?:diet|lifestyle|emotion|exercise|precautions/\d+))$"),
}
SPLIT = re.compile(r"[。；;！!？?\n]")
CONTENT = re.compile(r"[0-9A-Za-z一-鿿]")
def sentences(text):
    """按句末标点切开。只跳过没有任何汉字、字母、数字的碎片（表格线、空白）。"""
    for part in SPLIT.split(text):
        if CONTENT.search(part):
            yield part

def sha(text):
    return hashlib.sha256(text.encode()).hexdigest()

def sentence_set(value):
    return {norm(s) for _, text in strings(value) for s in sentences(text)}

def load_closed():
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location("g5_closed_templates", os.path.join(HERE, "g5-closed-templates.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

# ── 原稿索引：按字段、按行 ────────────────────────────────────────────────────────
ENVELOPE = {"formula", "candidate", "candidates"}
IDENTITY = ("name", "herbName", "syndrome", "diseaseName", "evidenceId")

def leaves(value, path=(), row=None):
    """逐个字符串叶子：路径（元组，含下标）与它所在的最内层数组行（行路径、行对象）。"""
    if isinstance(value, str):
        yield path, value, row
    elif isinstance(value, dict):
        for k, v in value.items():
            yield from leaves(v, path + (k,), row)
    elif isinstance(value, list):
        for i, v in enumerate(value):
            yield from leaves(v, path + (i,), (path + (i,), v) if isinstance(v, dict) else row)

def strip(path):
    """去掉开方稿的外壳（formula、candidate、candidates[0]）：主生成写 candidate.x，交付在 formula.candidates[0].x，是同一字段。"""
    p = list(path)
    while p and (isinstance(p[0], int) or p[0] in ENVELOPE):
        p.pop(0)
    return tuple(p)

def sig(path):
    # 编译器的单方 candidate 只对应 candidates[0]。备选方及其药味不得与首方共用句索引。
    pos = 1 if path[:1] == ("formula",) else 0
    alternate = (path[pos:pos+2] if len(path) > pos+1 and path[pos] == "candidates"
                 and type(path[pos+1]) is int and path[pos+1] > 0 else ())
    return alternate + tuple(s for s in strip(path) if not isinstance(s, int))

def identity(row):
    return {k: norm(row[k]) for k in IDENTITY if isinstance(row.get(k), str) and row[k].strip()}

def herb_names(row):
    return {norm(n) for n in re.split(r"[、，,/和及与]", row.get("herbName") or "") if n.strip()} if isinstance(row.get("herbName"), str) else set()

class RawIndex:
    def __init__(self, merged, origin):
        self.field = collections.defaultdict(set)      # 字段 → 整句
        self.where = {}                                # 整句 → 原稿路径（逐句证据用）
        self.rows = collections.defaultdict(dict)      # 行族 → {行路径: {"id":…, "fields": {栏: 整句}}}
        self.everything = set()
        self.text = []
        self.origin = origin
        for path, text, row in leaves(merged):
            self.text.append(norm(text))
            found = {norm(s) for s in sentences(text)}
            self.everything |= found
            self.field[sig(path)] |= found
            for s in found:
                self.where.setdefault((sig(path), s), path)
            if row and strip(row[0]):
                family = sig(row[0])
                entry = self.rows[family].setdefault(row[0], {"row":row[1], "id": identity(row[1]), "names": herb_names(row[1]),
                                                              "fields": collections.defaultdict(set)})
                entry["fields"][sig(path)[len(family):]] |= found

    def source(self, path):
        if path in self.origin:
            return self.origin[path][0]
        top = next((s for s in path if not isinstance(s, int)), "")
        rest = [s for s in strip(path) if not isinstance(s, int)]
        return self.origin.get("/".join(rest[:2])) or self.origin.get(rest[0] if rest else "") or self.origin.get(top)

    def classify(self, field, sentence):
        if sentence in self.field.get(field, ()) or sentence in self.everything:
            return "moved"
        return "partial" if any(sentence in text for text in self.text) else "absent"

def lookup(value, path):
    for step in path:
        try:
            value = value[step]
        except (KeyError, IndexError, TypeError):
            return None
    return value

def main_mechanism_source(in_row, chosen, index, projections):
    """同一行的 symptomPathogenesis 改栏名，不接受别行、节点兜底、截句或改写。"""
    family = ("modifications",)
    if (not chosen or sig(in_row[0]) != family or
            family+("targetPathogenesis",) not in projections):
        return None
    row, source = in_row[1], chosen[1]["row"]
    value = source.get("symptomPathogenesis")
    if not isinstance(value, str) or "targetPathogenesis" in source:
        return None
    value = value.strip()
    if (not 4 <= len(value.encode("utf-16-le"))//2 <= 40 or re.search(r"\d+(?:\.\d+)?\s*(?:g|克|mg|毫克)", value, re.I)
            or value != row.get("targetPathogenesis")):
        return None
    if any(not isinstance(row.get(k), str) or not row[k].strip() or row[k] != source.get(k)
           for k in ("trigger", "herbName", "reason")):
        return None
    action = {"add":"加","remove":"减","adjust":"调整"}.get(str(source.get("actionType"))) if "actionType" in source else source.get("action")
    if action not in ("加","减","调整") or row.get("action") != action:
        return None
    if sum(1 for item in index.rows[family].values() if item["row"].get("herbName")==row["herbName"]
           and item["row"].get("trigger")==row["trigger"]) != 1:
        return None
    return chosen[0]+("symptomPathogenesis",)

def attribute(delivered, stage, index, projections):
    """逐句判定。产出 (路径串, 段落, 原句, 判定, 原稿路径)。判定：in_raw / moved / partial / absent。"""
    grouped = collections.OrderedDict()
    for path, text, row in leaves(delivered):
        pointer = "/" + "/".join(map(str, path))
        if MODEL_NARRATIVE[stage].match(pointer):
            in_row = row if row and strip(row[0]) else None
            grouped.setdefault(in_row[0] if in_row else ("", pointer), (in_row, []))[1].append((path, pointer, text))
    for in_row, items in grouped.values():
        chosen = None
        if in_row:
            family = sig(in_row[0])
            wanted = identity(in_row[1])
            # 同行各栏必须取自同一条原稿行：在名字对得上的原稿行里取命中句最多的一条，其余行的句子不算。
            best = -1
            for raw_path, entry in index.rows.get(family, {}).items():
                # 原稿行带着的名字栏必须相同（成药行原稿只有 evidenceId，药名是服务端按说明书补的，就按 evidenceId 对）。
                # 一条原稿加减行写了两味药、交付拆成两行时，按其中一味对行。
                if any(k in entry["id"] and entry["id"][k] != v and not (k == "herbName" and v in entry["names"]) for k, v in wanted.items()):
                    continue
                hits = sum(norm(s) in entry["fields"].get(sig(path)[len(family):], ()) for path, _, text in items for s in sentences(text))
                if hits > best:
                    best, chosen = hits, (raw_path, entry)
        mechanism = main_mechanism_source(in_row, chosen, index, projections) if stage == "prescribe" and in_row else None
        for path, pointer, text in items:
            field = sig(path)
            section = pointer.split("/")[1]
            for s in sentences(text):
                n = norm(s)
                if in_row:
                    hit = bool(chosen) and n in chosen[1]["fields"].get(field[len(sig(in_row[0])):], ())
                    origin = chosen[0] + tuple(field[len(sig(in_row[0])):]) if hit else None
                    if mechanism and field == ("modifications","targetPathogenesis"):
                        hit, origin = True, mechanism
                else:
                    sources = [field]
                    extra, count = projections.get(field, ([], None))
                    parent = lookup(delivered, path[:-1]) if isinstance(path[-1], int) else None
                    if extra and (count is None or (isinstance(parent, list) and len(parent) == count)):
                        sources += extra
                    found = next((src for src in sources if n in index.field.get(src, ())), None)
                    hit = found is not None
                    origin = index.where.get((found, n)) if hit else None
                yield pointer, section, s, "in_raw" if hit else index.classify(field, n), origin

# ── 辨证定向修订：改动只许落在回执点名的字段 ────────────────────────────────────
MISSING = object()

def changed_leaf_paths(before, after, prefix=""):
    """与 m03-v2-revision.ts changedLeafPaths 同一口径（数组长度不同报数组本身）。"""
    if isinstance(before, list) and isinstance(after, list):
        if len(before) != len(after):
            return [prefix]
        return [p for i, (x, y) in enumerate(zip(before, after)) for p in changed_leaf_paths(x, y, f"{prefix}[{i}]")]
    if isinstance(before, dict) and isinstance(after, dict):
        return [p for k in sorted({*before, *after})
                for p in changed_leaf_paths(before.get(k, MISSING), after.get(k, MISSING), f"{prefix}.{k}" if prefix else k)]
    if before is MISSING or after is MISSING:
        return [] if before is after else [prefix]
    return [] if json.dumps(before, sort_keys=True) == json.dumps(after, sort_keys=True) else [prefix]

def target_segments(target):
    out = []
    for part in filter(None, target.split(".")):
        if part.endswith("[]"):
            out.append((part[:-2], "each"))
        else:
            indexed = re.fullmatch(r"(.+)\[(\d+)\]", part)
            out.append((indexed.group(1), int(indexed.group(2))) if indexed else (part, None))
    return out

def path_segments(path):
    out = []
    for part in filter(None, path.split(".")):
        match = re.fullmatch(r"([^\[\]]+)((?:\[\d+\])*)", part)
        if not match:
            out.append((part, None))
            continue
        indexes = [int(i) for i in re.findall(r"\[(\d+)\]", match.group(2))]
        out.append((match.group(1), indexes[0] if indexes else None))
        out += [("", i) for i in indexes[1:]]
    return out

def path_within_targets(path, targets):
    changed = path_segments(path)
    for target in targets:
        wanted = target_segments(target)
        if not wanted or len(wanted) > len(changed):
            continue
        for at, (key, mode) in enumerate(wanted):
            actual_key, actual_index = changed[at]
            if key != actual_key:
                break
            if mode == "each":
                if actual_index is None:
                    break
            elif mode is not None:
                if actual_index != mode:
                    break
            elif at != len(wanted) - 1 and actual_index is not None:
                break
        else:
            return True
    return False

def scoped_merge_valid(base, merged, fields):
    changed = changed_leaf_paths(base, merged)
    return bool(changed) and all(path_within_targets(path, fields) for path in changed)

def scoped_sources(base, merged, patch, patch_id):
    """逐叶回查改动原文。保留数组下标，按路径作答时原稿引用保留完整键名。"""
    sources = {}
    for path, text, _ in leaves(merged):
        if lookup(base, path) == text:
            continue
        tag = "".join(f"[{k}]" if isinstance(k, int) else "."+k for k in path).lstrip(".")
        tagged = ("byPath", tag)
        # 整组按顶层完整名称作答时，原文路径的首段为字段标签，后续仍是原数组下标和键。
        paths = {path, tagged, (tag,)}
        for at, part in enumerate(path):
            if isinstance(part, int):
                label = "".join(f"[{k}]" if isinstance(k, int) else "."+k for k in path[:at]).lstrip(".")
                paths.add((label, *path[at:]))
                if label == "overview.tcmDiseaseDifferentials":
                    paths.add((f"{label}[{part}]", *path[at+1:]))
        candidates = [p for p in paths if lookup(patch, p) == text]
        if len(candidates) != 1:
            return None
        sources[path] = (patch_id, candidates[0])
    return sources

def bind_sources(origin, call, value):
    # 新稿按顶层覆盖，已被覆盖的半稿不能再为同一路径提供修订回执。
    for path in list(origin):
        if isinstance(path, tuple) and path[0] in value:
            del origin[path]
    origin.update({name: call.get("id") for name in value})
    origin.update(call.get("_scoped", {}))

# ── 随访 ──────────────────────────────────────────────────────────────────────
TIMELINE_START = "<!-- FOLLOWUP_TIMELINE_JSON_START -->"
TIMELINE_END = "<!-- FOLLOWUP_TIMELINE_JSON_END -->"
LABEL = re.compile(r"^\s*\*\*([^*]+)\*\*\s*[：:]\s*")

def leaf(value):
    return norm(value).rstrip("。.;,")

def wire_hash(value):
    return sha(json.dumps(value, ensure_ascii=False, separators=(",", ":")))

def review_timeline(items, body, authored, template_digest, closed, counter, note):
    """结构化时间轴。与无模型渲染逐句相同的整块按模板计；否则逐格核对：模型稿同一行的同一栏、登记过的固定格、与正文同源的两处绑定。"""
    if wire_hash(items) == template_digest:
        counter["template"] += len(items)
        for at, row in enumerate(items):
            note(f"/timelineItems/{at}", "template", json.dumps(row,ensure_ascii=False,separators=(",",":")), ("m05.fixed.timeline", at))
        return
    literal = closed.timeline()
    if not literal or not isinstance(authored, dict):
        counter["not_in_raw"] += len(items)
        for at, row in enumerate(items):
            note(f"/timelineItems/{at}", "absent", json.dumps(row,ensure_ascii=False,separators=(",",":")))
        return
    first = re.search(r"^\s*\*\*首次复诊时间\*\*[：:](.*)$", body, re.M)
    safety = set()
    observed = re.search(r"^\s*\*\*安全性观察\*\*[：:]服药期间请留意：(.*)；如出现上述情况，请及时复诊。?\s*$", body, re.M)
    for phrase in (observed.group(1).split("；") if observed else []):
        phrase = phrase.strip()
        if phrase:
            safety.add(leaf(f"{phrase}时提前复诊" if re.match(r"(?:服药|用药|治疗|出现|如出现|若出现)", phrase) else f"出现{phrase}时提前复诊"))
    fixed_cell = {kind: {leaf(v) for v in values} for kind, values in literal.items()}
    draft = authored.get("timeline")
    raw_rows = {i:r for i,r in enumerate(draft) if isinstance(r, dict)} if isinstance(draft,list) else {}
    default = (len(items) == 2 and [leaf(i["action"]) for i in items] == [leaf(v) for v in literal["action"]]
               and leaf(items[1]["time"]) in fixed_cell["time"])
    def mark(pos, field, value, origin=None, fixed=False):
        kind = "in_raw" if origin else "template" if fixed else "absent"
        counter["not_in_raw" if kind=="absent" else kind] += 1
        note(f"/timelineItems/{pos}/{field}", kind, value, origin or (("m05.fixed.cell",pos,field) if fixed else None))
    for at, item in enumerate(items):
        # 每条交付记录只能消耗一条原稿。重复动作先按第一个同源行取证，不能跨行拼接。
        ix = None if default else next((i for i,r in raw_rows.items()
            if isinstance(r.get("action"), str) and leaf(r["action"]) == leaf(item["action"])
            and (at == 0 or isinstance(r.get("time"), str) and leaf(r["time"]) == leaf(item["time"]))), None)
        raw = raw_rows.pop(ix) if ix is not None else {}
        # 第一条的时间与正文「首次复诊时间」同源，其余取自模型稿同一行。
        mark(at, "time", item["time"], ("timeline",ix,"time") if at and ix is not None else None,
             bool(first) and leaf(item["time"]) == leaf(first.group(1)) if at == 0 else default)
        mark(at, "action", item["action"], ("timeline",ix,"action") if ix is not None else None, default)
        for key in ("indicators", "triggers"):
            values = authored.get("monitoringIndicators") if default and key == "indicators" else raw.get(key)
            prefix = ("monitoringIndicators",) if default else ("timeline",ix,key)
            available = {j:leaf(v) for j,v in enumerate(values) if isinstance(v,str)} if isinstance(values,list) else {}
            extra = set(fixed_cell[key]) if default else set()
            if key == "triggers" and at == 0:
                extra.update(safety)
            for j,value in enumerate(item[key]):
                text = leaf(value)
                own = next((k for k,v in available.items() if v==text),None)
                mark(at, f"{key}/{j}", value, (*prefix,own) if own is not None else None, text in extra)
                if own is not None:
                    del available[own]
                else:
                    extra.discard(text)
    for key in set().union(*(i.keys() for i in items)) - {"time", "action", "indicators", "triggers"}:
        counter["not_in_raw"] += 1
        note("timeline/" + str(key), "absent")

def review_followup(out, calls, stats, missing, closed, record):
    stage = out.get("assess") or {}
    text = stage.get("content")
    timeline = stage.get("timelineItems")
    receipts = [c for c in calls if c.get("part")=="followup" and c.get("decision")]
    if (stage.get("status")!=200 or stage.get("ended") is not True or stage.get("errors")
            or not isinstance(text,str) or not text.strip() or len(receipts)!=1
            or TIMELINE_START in text or TIMELINE_END in text
            or not isinstance(timeline, list) or not 1 <= len(timeline) <= 8
            or not all(isinstance(row,dict) and set(row)=={"time","action","indicators","triggers"}
                       and all(isinstance(row[k],str) and row[k].strip() for k in ("time","action"))
                       and all(isinstance(row[k],list) and all(isinstance(s,str) and s.strip() for s in row[k])
                               for k in ("indicators","triggers")) for row in timeline)
            or receipts[0].get("digest") != wire_hash([text,timeline])):
        missing["assess.delivery"] += 1
        return
    receipt = receipts[0]
    templates = receipt.get("sentences")
    if ("source" not in receipt or not isinstance(templates,list) or not templates
            or not isinstance(receipt.get("templateTimeline"),str) or not re.fullmatch(r"[0-9a-f]{64}",receipt["templateTimeline"])
            or not all(isinstance(s,str) and re.fullmatch(r"[0-9a-f]{64}",s) for s in templates)):
        missing["assess.template"] += 1
        return
    # 模板句摘要只在生成处与摘要算法都对得上源码时才算数。
    if not closed.receipt_templates():
        missing["assess.templateSource"] += 1
        return
    source = receipt["source"]
    authored = chosen = None
    if source is not None:
        chosen = next((c for c in calls if c.get("part")=="authored" and c["digest"]==source
                       and c["t"]<=receipt["t"]),None)
        if not chosen:
            missing["assess.source"] += 1
            return
        authored = chosen["value"]
    counter = stats["assess.followup"]
    fields = {k: {norm(s) for s in sentences(v)} for k, v in (authored or {}).items() if isinstance(v, str)}
    everything = sentence_set(authored) if authored else set()
    whole = [norm(v) for _, v in strings(authored)] if authored else []
    delivered_fields = set()
    def note(where, verdict, sentence="", field=None):
        origin = (field,) if isinstance(field,str) else field
        call = chosen["id"] if verdict=="in_raw" and chosen else None
        record("assess", where if where.startswith("/") else "/content/"+where, sentence, verdict, origin, call)
    body = text
    # 注释只应是机器标记。带中文的注释是正文藏在注释里，不能随注释一起略过。
    for comment in re.findall(r"<!--[\s\S]*?-->", body):
        if re.search(r"[一-鿿]", comment):
            counter["not_in_raw"] += 1
            note("comment", "absent", comment)
    fixed = collections.Counter(templates)
    seen = 0
    section = None
    for line in re.sub(r"<!--[\s\S]*?-->", "", body).split("\n"):
        heading = re.match(r"^\s*##\s+(.+?)\s*$", line)
        if heading:
            section = heading.group(1)
        label = None
        for sentence in sentences(line):
            seen += 1
            token = sha(sentence.strip())
            started = LABEL.match(sentence)
            if started:
                label = started.group(1)
            where = str(seen-1)
            if fixed[token] > 0:
                fixed[token] -= 1
                counter["template"] += 1
                note(where, "template", sentence, "m05.fixed.sentence")
                continue
            # 栏名只认登记过的；栏名后面的文字只许出自该栏对应的模型稿字段，无栏名的行按所在章节定字段。
            field = closed.label_field(label) if label else closed.section_field(section) if section else None
            phrase = norm(LABEL.sub("", sentence) if started else sentence)
            if started and not phrase and (field or label == "无效或加重的处置预案"):
                continue
            if field and phrase in fields.get(field, ()):
                counter["in_raw"] += 1
                delivered_fields.add(field)
                note(where, "in_raw", sentence, field)
            elif authored and closed.urgent_care(label, LABEL.sub("", sentence) if started else sentence, authored.get("urgentSigns")):
                counter["in_raw"] += 1
                note(where, "in_raw", sentence, "urgentSigns")
            elif authored and closed.dimension_heading(sentence, authored.get("dimensions")):
                counter["template"] += 1
                note(where, "template", sentence, "m05.dimension.heading")
            else:
                verdict = "moved" if phrase in everything else "partial" if any(phrase in v for v in whole) else "absent"
                counter["not_in_raw"] += 1
                if verdict != "absent":
                    counter[verdict] += 1
                note(where, verdict, sentence)
    review_timeline(timeline, body, authored, receipt["templateTimeline"], closed, counter, note)
    if not seen:
        missing["assess.empty"] += 1
    # 回执说采用了模型稿，而必填三栏一句都没有交付：稿子被整栏换成了模板，却没有记录。
    for field in ("reviewFocus", "efficacyCriteria", "lifestyle"):
        if fields.get(field) and field not in delivered_fields:
            missing["assess.authoredNotDelivered"] += 1

# ── 开方：删除台账、去药记录 ────────────────────────────────────────────────────
def proposal_envelope(raw, closed, missing):
    """先按编译器的归位约定确定唯一有效字段，避免 strip() 从未采用的同名字段借句。"""
    inner = raw.get("candidate")
    moved = set()
    if not isinstance(inner, dict):
        return raw, moved
    fields = ("nonPharma", "modifications", "patentAndWestern")
    if not any(name in inner for name in fields):
        return raw, moved
    # 不改变 trace 原值及其摘要。顶层即使为空对象或空数组，仍遮住内层写法。
    result = {**raw, "candidate": dict(inner)}
    verified = closed.proposal_envelope()
    if not verified:
        missing["prescribe.envelope"] += 1
    for name in fields:
        if name in inner:
            nested = result["candidate"].pop(name)
            if verified and result.get(name) is None and nested is not None:
                result[name] = nested
                moved.add(name)
    return result, moved

def western_problems(calls, raw, delivered, closed):
    plans = [c for c in calls if c.get("decision") and c.get("part") == "medicine_plan"]
    drafts = [c for c in calls if c.get("part") == "medicine_planner" and not c.get("decision")]
    rows = lookup(delivered, ("formula","patentAndWestern"))
    if (len(plans) != 1 or not drafts or not raw or not isinstance(rows,list)
            or type(plans[0].get("t")) is not int or plans[0]["t"] > min(c["t"] for c in raw)):
        return {}
    proofs = {}
    for pos,row in enumerate(rows):
        if not isinstance(row,dict) or sum(isinstance(v,dict) and v.get("evidenceId")==row.get("evidenceId") for v in rows)!=1:
            continue
        matches = [(c["id"],i) for c in drafts if (i:=closed.western_problem(row,plans[0],c)) is not None]
        if len(matches)==1:
            proofs[f"/formula/patentAndWestern/{pos}/correspondingProblem"] = matches[0]
    return proofs


def medicine_notices(calls, raw, delivered, merged, closed):
    """写稿前选定的计划、签名前的独立回执和交付行必须一一对应。不得借本例其余药品或被拒稿的句子。"""
    plans = [c for c in calls if c.get("decision") and c.get("part") == "medicine_plan"]
    if len(plans) != 1 or not raw:
        return {}
    plan, = plans
    fields = plan.get("fields")
    if (type(plan.get("t")) is not int or plan["t"] > min(c["t"] for c in raw)
            or not isinstance(fields, list) or not 1 <= len(fields) <= 6
            or any(not isinstance(s, str) or not re.fullmatch("[a-f0-9]{64}", s) for s in fields)
            or len(set(fields)) != len(fields) or wire_hash(fields) != plan.get("digest")):
        return {}
    rows = lookup(delivered, ("formula", "patentAndWestern"))
    original = merged.get("patentAndWestern", [])
    if not isinstance(rows, list) or not isinstance(original, list):
        return {}
    notices = {}
    for pos, row in enumerate(rows):
        if not isinstance(row, dict) or not closed.medicine_notice(row):
            continue
        ident = row["evidenceId"]
        if sum(isinstance(r, dict) and r.get("evidenceId") == ident for r in rows) != 1:
            continue
        # 模型补写了不同的关系句时，即使交付句本身合法也不把改写算作新增模板。
        if any(isinstance(r, dict) and r.get("evidenceId") == ident
               and "relationship" in r and r["relationship"] != row["relationship"] for r in original):
            continue
        binding = wire_hash([row[k] for k in ("type","name","evidenceId","evidenceFingerprint","relationship")])
        if binding in fields:
            notices[f"/formula/patentAndWestern/{pos}/relationship"] = ("m04.plan.relationship", fields.index(binding))
    return notices

def raw_modifications(merged):
    for holder in (merged, merged.get("formula"), merged.get("candidate")):
        if isinstance(holder, dict) and isinstance(holder.get("modifications"), list):
            return holder["modifications"]
    return []

AUTHOR = "authored_modifications"
TOPUP = "topup_modifications"
SUPPLEMENT_PROMPTS = {
    AUTHOR: "你是中医主治医师。证型、治法、方药已定，现在为这位患者写随证加减",
    TOPUP: "你是中医主治医师。证型、治法、方药已定，现在为本例补写随证加减。",
}
AUTHOR_FIELDS = ("trigger", "herbName", "dose", "reason", "symptomPathogenesis")

def affirmed_triggers(d, calls, parse):
    # 全组一次走实际极性判据。只把病历对应栏传给本机子进程，原文不进报告。
    pending = {}
    for path in sorted(Path(d).glob("*.r1.json")):
        key = os.path.basename(path)[:-len(".r1.json")]
        terms = {r["trigger"].strip() for c in calls.get(key, []) if c["part"] in SUPPLEMENT_PROMPTS and not c.get("decision")
                 for r in c["value"][:6] if isinstance(r,dict) and isinstance(r.get("trigger"),str)}
        if not terms:
            continue
        with open(path) as stream:
            case = json.load(stream).get("input") or {}
        symptoms = case.get("symptoms") or {}
        facts = [case.get("chiefComplaint"), symptoms.get("presentHistory"), symptoms.get("现病史")]
        pending[key] = {"stage":"recorded_triggers","base":facts,"fields":sorted(terms)}
    if not pending:
        return {}
    tested = parse(list(pending.values()))
    return {k:set(result) for k,result in zip(pending,tested,strict=True) if isinstance(result,list)}

def medication_amount(value):
    """只比较同一计量单位下的十进制数值。按字符串精确核对，不作浮点舍入或克、毫升换算。"""
    if not isinstance(value, str):
        return None
    match = re.fullmatch(r"([0-9]+)(?:\.([0-9]+))?\s*(g|克|ml|毫升)", value.strip(), re.I)
    if not match:
        return None
    whole, fraction, unit = match.groups()
    whole = whole.lstrip("0")
    fraction = (fraction or "").rstrip("0")
    if not whole and not fraction:
        return None
    return (whole or "0", fraction, "g" if unit.lower() in ("g", "克") else "ml")


def modification_action(row):
    """原稿 actionType 和交付 action 的闭集。双写冲突、空字段和陌生值均不能作证。"""
    actions = {"add":"加", "remove":"减", "adjust":"调整"}
    raw = row.get("actionType")
    action = row.get("action")
    if "actionType" in row:
        if not isinstance(raw,str) or raw not in actions or ("action" in row and action != actions[raw]):
            return None
        return actions[raw]
    return action if action in actions.values() else None


def modification_dose_agrees(raw, delivered, action):
    def doses(row):
        return [row[k] for k in ("dose", "doseOrHandling") if k in row]
    before, after = doses(raw), doses(delivered)
    if action == "减":
        return all(d is None or d == "" for d in before + after)
    # 正常下发必须有剂量栏，不能拿另一个字段的量给空栏背书。
    if not before or not after or ("action" in delivered and "doseOrHandling" not in delivered):
        return False
    amount = medication_amount(before[0])
    return amount is not None and all(medication_amount(d) == amount for d in before + after)


def authored_additions(affirmed, delivered, merged, entries, closed, missing):
    """专写和补位分别反查，只有逐栏一致的新增行可作证。主稿旧行不能借用其他行或其他调用。"""
    receipts = [d for d in entries if d["part"] in SUPPLEMENT_PROMPTS and d.get("decision")]
    originals = {name for row in raw_modifications(merged) if isinstance(row, dict) for name in herb_names(row)}
    sources = collections.defaultdict(list)
    for receipt in receipts:
        part = receipt["part"]
        if not closed.authored_addition(topup=part == TOPUP):
            missing["unmatched."+part] += 1
            continue
        calls = [d for d in entries if d["part"] == part and not d.get("decision")
                 and type(d.get("t")) is int and type(receipt.get("t")) is int
                 and d["t"] <= receipt["t"] and d["digest"] == receipt.get("digest")]
        fields = receipt.get("fields")
        if (len(calls) != 1 or calls[0].get("replay") or not isinstance(fields, list)
                or not 1 <= len(fields) <= (1 if part == TOPUP else 6)
                or any(not isinstance(f, str) for f in fields) or len(set(fields)) != len(fields)):
            missing["unmatched."+part] += 1
            continue
        raw, = calls
        by_hash = collections.defaultdict(list)
        for i, row in enumerate(raw["value"][:6]):
            if not isinstance(row,dict):
                continue
            values = tuple(row[k].strip() if isinstance(row.get(k),str) else "" for k in AUTHOR_FIELDS)
            by_hash[wire_hash(values)].append((i, values))
        for field in fields:
            if len(by_hash[field]) != 1:
                missing["unmatched."+part] += 1
                continue
            i, values = by_hash[field][0]
            trigger, herb, dose, reason, mechanism = values
            if (not all(values) or norm(herb) in originals or not re.fullmatch(r"(?:[1-9]\d*(?:\.\d+)?|0\.\d*[1-9]\d*)\s*(?:g|克)",dose)
                    or trigger not in affirmed):
                continue
            sources[herb].append((raw["id"], i, ("本例已见"+trigger, dose, reason, mechanism)))
    rows = (delivered.get("formula") or {}).get("modifications") or []
    names = collections.Counter(r.get("herbName") for r in rows if isinstance(r,dict) and isinstance(r.get("herbName"),str))
    verified = {}
    for j, row in enumerate(rows):
        name = row.get("herbName") if isinstance(row,dict) else None
        if not isinstance(name,str) or names[name] != 1 or len(sources[name]) != 1:
            continue
        call, i, (trigger, dose, reason, mechanism) = sources[name][0]
        if (tuple(row.get(k) for k in ("trigger","reason","targetPathogenesis")) == (trigger,reason,mechanism)
                and row.get("action") == "加" and modification_action(row) == "加" and "doseOrHandling" in row
                and modification_dose_agrees({"dose":dose},row,"加")):
            verified[j] = (call, i)
    return verified

def review_deletions(delivered, merged, revision_drops, missing, violations, closed, additions=()):
    """台账要能解释每一条不见了的原稿加减行；原因必须是闭集里的代码与原因句；交付里不得有原稿没有的加减行。返回改动是否已记账。"""
    formula = delivered.get("formula") or {}
    ledger = formula.get("modificationReview")
    rows = formula.get("modifications") or []
    original = raw_modifications(merged)
    if not rows and not original and ledger is None:
        return True
    kept = set()
    used = set()
    added = 0
    changed = False
    for j, row in enumerate(rows):
        if j in additions:
            continue
        name = norm(row.get("herbName") or "") if isinstance(row, dict) else ""
        matches = [i for i, raw in enumerate(original) if isinstance(raw,dict) and name and name in herb_names(raw)]
        if not matches:
            added += 1
            continue
        # 同名不同条件不能互借剂量。两味合写可各取一次，同一原行同一味不能再用。
        matches = [i for i in matches if (i,name) not in used]
        caught = None
        if not matches:
            caught = "duplicate"
        if not caught:
            matches = [i for i in matches if all(
                isinstance(row.get(k),str) and row[k].strip() and isinstance(original[i].get(k),str)
                and norm(original[i][k]) == norm(row[k]) for k in ("trigger","reason"))]
            if len(matches) > 1:
                # 同名同症同理由但病机不同，不能取一行的量和另一行的病机。
                matches = [i for i in matches if norm(row.get("targetPathogenesis",row.get("symptomPathogenesis"))) ==
                           norm(original[i].get("targetPathogenesis",original[i].get("symptomPathogenesis")))]
            if not matches:
                caught = "row"
        action = modification_action(row)
        if not caught:
            matches = [i for i in matches if action and modification_action(original[i]) == action]
            if not matches:
                caught = "action"
        if not caught:
            matches = [i for i in matches if modification_dose_agrees(original[i],row,action)]
            if not matches:
                caught = "dose"
        if caught:
            violations["prescribe.modifications."+caught] += 1
            changed = True
            continue
        match = matches[0]
        kept.add(match)
        used.add((match,name))
    if added:
        violations["prescribe.modifications.added"] += added
    if not isinstance(ledger,dict):
        missing["prescribe.deletionLedger"] += 1
        return False
    submitted, retained, dropped = (ledger.get(k) for k in ("submittedCount","retainedCount","droppedCount"))
    reasons = ledger.get("droppedReasons")
    if (any(type(v) is not int or v<0 for v in [submitted,retained,dropped])
            or submitted!=retained+dropped or retained!=len(rows) or submitted<len(original)+len(additions)
            or not isinstance(reasons,list) or any(not isinstance(r,dict)
                or type(r.get("count")) is not int or r["count"]<=0
                or not str(r.get("code") or "").strip() or not str(r.get("message") or "").strip() for r in reasons)
            or sum(r["count"] for r in reasons)!=dropped):
        missing["prescribe.deletionLedger"] += 1
        return False
    table = closed.drop_reasons()
    by_revision = sum(r["count"] for r in reasons if r["code"] == "conflicts_with_precaution")
    if (any(table.get(r["code"]) is None or r["message"] != table[r["code"]] for r in reasons)
            # 每条不见了的原稿行都要有删除原因顶着。
            or dropped < len(original) - len(kept)
            # 模型复核删的行：台账条数不得多于回执采纳的删除编号，采纳了删除就必须记在台账里。
            or by_revision > revision_drops or (revision_drops > 0 and by_revision == 0)):
        missing["prescribe.deletionLedger"] += 1
        return False
    return not added and not changed

PRECAUTION_SAFETY_REASONS = {"dose_like","prohibited_instruction","unbound_instruction"}

def verified_precaution_drops(call, delivered, rows, closed, measurement):
    """只有本次原文、编译器复算、源回执和最终保留行都吻合时，才认可安全剔除。"""
    if (not closed or not measurement or measurement.get("pipeline")!="v2" or not measurement.get("sourceDigest")
            or measurement["sourceDigest"]!=closed.clinical_source_digest()):
        return False
    path = ("nonPharma","precautions")
    before = lookup(call["_original"],path)
    kept = lookup(call["value"],path)
    shown = lookup(delivered,path)
    if not all(isinstance(a,list) for a in (before,kept,shown)) or len(before)<=6:
        return False
    def distinct(pairs):
        if len(dict(pairs))!=len(pairs):
            raise ValueError("ambiguous keys")
        return dict(pairs)
    try:
        wire = json.loads(call["content"],object_pairs_hook=distinct)
    except (TypeError, ValueError):
        return False
    if lookup(wire,path)!=before:
        return False
    reasons = closed.precaution_safety_reasons(before)
    if not reasons:
        return False
    recomputed = [{"index":i,"reason":reason,"digest":wire_hash(before[i]),"path":path,"call":call["id"]}
                  for i,reason in enumerate(reasons) if reason]
    if rows!=recomputed or kept!=[s for s,reason in zip(before,reasons) if not reason]:
        return False
    # 若后续另有重写、顺序不符或保留行又消失，不用入口删除凭据替后续变化销项。
    # 已经交付的附加提示仍须逐句通过独立的来源审核。
    if not all(isinstance(item,str) for item in shown):
        return False
    ordered = iter(shown)
    if any(not any(text.strip()==item for item in ordered) for text in kept):
        return False
    return not any(text.strip() in line for text,reason in zip(before,reasons)
                   if reason in PRECAUTION_SAFETY_REASONS for line in shown)

def review_ingress(call, delivered, additions, missing, violations, *, closed=None, measurement=None):
    """入口未通过的行不在编译器的 submittedCount 中，也不能借交付台账充抵或借回原句。"""
    drops = call.get("_ingress", ())
    if not drops:
        return
    # 证明采用了哪份原稿，不等于已获准丢弃尾部风险提示。保留逐项阻断。
    precautions = [r for r in drops if r["path"][-1]=="precautions"]
    clipped = sum(row["reason"] not in PRECAUTION_SAFETY_REASONS for row in precautions)
    if clipped:
        missing["prescribe.clippedPrecautions"] += clipped
    if len(precautions)>clipped and not verified_precaution_drops(call,delivered,precautions,closed,measurement):
        missing["prescribe.unverifiedPrecautionFilter"] += len(precautions)-clipped
    formula = delivered.get("formula") or {}
    if any(row["path"][-1] == "modifications" for row in drops):
        ledger = formula.get("modificationReview")
        # 多出的提交行可能是教材展开，但入口回执没有这种证明。缺独立凭据时不能归入入口删行。
        if isinstance(ledger,dict) and ledger.get("submittedCount") != len(raw_modifications(call["value"])) + len(additions):
            missing["prescribe.ingressLedger"] += 1
    # 加减已有 review_deletions 和逐句归属检查。治疗项目不一定包含叙述句，另查代码是否来自被删行。
    for path, identity_key in ((M04_ARRAYS[1],"evidenceId"), (M04_ARRAYS[2],"projectCode")):
        field = path[-1]
        relevant = [r for r in drops if r["path"][-1] == field]
        if not relevant:
            continue
        kept = lookup(call["value"],path)
        actual = formula if len(path) == 1 else delivered.get("nonPharma") or {}
        def ids(rows):
            return {r[identity_key] for r in rows if isinstance(r,dict) and isinstance(r.get(identity_key),str) and r[identity_key]}
        removed = ids([lookup(call["_original"], (*r["path"],r["index"])) for r in relevant])
        reintroduced = (removed - ids(kept)) & ids(actual.get(field) or [])
        if reintroduced:
            violations["prescribe.ingressReintroduced."+field] += len(reintroduced)


def first_candidate(payload):
    if isinstance(payload.get("candidate"), dict):
        return payload["candidate"]
    formula = payload.get("formula")
    candidates = formula.get("candidates") if isinstance(formula, dict) else None
    return candidates[0] if isinstance(candidates, list) and candidates and isinstance(candidates[0], dict) else {}

def align_processing(delivered, merged, closed):
    """只在对行用的副本里投影药名，原稿和对外报告中的原名都保留。"""
    before = first_candidate(merged).get("herbs") or []
    after = first_candidate(delivered).get("herbs") or []
    if not before or not after:
        return merged
    def by_name(rows):
        index = collections.defaultdict(list)
        for i, row in enumerate(rows):
            if isinstance(row,dict) and isinstance(row.get("name"),str):
                index[row["name"]].append(i)
        return index
    original, final = by_name(before), by_name(after)
    pairs = closed.processing_pairs()
    targets = collections.Counter(pairs[name][0] for name in original if name in pairs)
    aligned = merged
    for name, positions in original.items():
        if name not in pairs or len(positions)!=1:
            continue
        base, prep = pairs[name]
        if base in original or targets[base]!=1:
            continue
        # 原名完整保留时，仅能从完整前缀逐字推出炮制栏。不得用短写、近似名或其它药味借证。
        target = base
        if name in final:
            if base in final or name!=prep+base or not closed.verified(
                    "m04.processing.written","src/lib/m04-proposal-compiler.ts","keepWrittenPreparation",
                    ["written !== processing + base", "entry.preparation !== processing", "!knownWithSameDose(written, base)"]):
                continue
            target=name
        if len(final[target])!=1:
            continue
        left, right = before[positions[0]], after[final[target][0]]
        if (left.get("processing") not in (None,"",prep) or right.get("processing")!=prep
                or not isinstance(left.get("dose"),str) or not left["dose"].strip()
                or any(right.get(k)!=v for k,v in left.items() if k not in ("name","processing"))):
            continue
        if aligned is merged:
            aligned = copy.deepcopy(merged)
        first_candidate(aligned)["herbs"][positions[0]].update(name=target, processing=prep)
    return aligned

def removal_reason_matches(name, reason, original, closed):
    """核对删除说明是否来自定稿或保底的理由模板。人群和剂量临床前提仍须单独经过安全审计。"""
    safety = "src/lib/m04-modification-safety.ts"
    salvage = "src/lib/m04-salvage.ts"
    population = "src/lib/special-population-labels.ts"
    prune = closed.src.declaration(safety, "dropSafetyConflictingM04CandidateHerbs")
    fallback = closed.src.declaration(salvage, "removalReason")
    dose = closed.src.declaration(safety, "finalizeDoseIssue")
    # 固定原因只从返回位置、removed.push 的原因值和人群标签表读取，不匹配注释中的片段。
    fixed = set(re.findall(r'\breturn "([^"\n]+)";', fallback + dose))
    fixed.update(re.findall(r'removed\.push\(\{ name, reason: "([^"\n]+)"', prune))
    withheld = re.search(r'reason: withheldForAge\s*\? "([^"\n]+)"\s*: "([^"\n]+)"', prune)
    if withheld:
        fixed.update(withheld.groups())
    if "specialPopulationConflictLabel(" in prune:
        fixed.update(re.findall(r': "([^"\n]+)"', closed.src.declaration(population, "SAFETY_PRUNE_POPULATION_LABELS")))
        fixed.update(re.findall(r'\|\| "([^"\n]+)"', closed.src.declaration(population, "specialPopulationConflictLabel")))
    if reason in fixed:
        return True
    if ('用量超出可核对的范围，' in fallback and reason in {
            "用量超出可核对的范围，须由医生单独定量；如需使用请医生另定用量",
            "用量超出可核对的范围，有毒或缺少可压的上限，系统不自动减量；如需使用请医生另定用量"}):
        return True
    if reason == "与方中同一味药重复":
        return '"与方中同一味药重复"' in closed.src.declaration(salvage, "applyRule")
    if reason.startswith("写的用量") and "写的用量" in dose:
        amount = original[name].get("dose")
        if not isinstance(amount,str) or not amount.strip():
            return False
        return bool(re.fullmatch("写的用量"+re.escape(amount)+
            r"(?:明显超出常用范围|超过(?:儿童折算|《中国药典》)上限[0-9]+(?:\.[0-9]+)?g，有毒药味不由系统自动减量)，未列入本方；如需使用请医生另定用量",reason))
    if reason.startswith("《中药学》"):
        return ("recordCaution.recordFindings.join" in prune and
                bool(re.fullmatch(r"《中药学》「[^「」]+者(?:忌|不宜|禁)[^「」]*」，本例[^；。]+",reason)))
    # 配对和同源说明必须点名原稿中的另一味，不能用虚构的同用药来解释删除。
    for peer in original.keys() - {name}:
        if not reason.startswith("与"+peer):
            continue
        suffix = reason[len(peer)+1:]
        if suffix in ("属十八反","属十九畏","属十八反十九畏") and "pair.category" in prune:
            return True
        if suffix in ("同属补气的参类，不重复使用","同属乌头类，同一张处方只留一味",
                      "是同一味药的不同炮制品，不重复使用") and suffix in prune:
            return True
        groups = closed.src.text("src/data/tcm-same-source-herbs.source.json")
        if groups and "group.reason" in prune and any(
                group["reason"] == suffix and {name,peer} <= set(group["herbs"]) for group in json.loads(groups)["groups"]):
            return True
    return False


def recorded_removals(before, after, closed):
    """读取完整删除项。原因中可以嵌套一对括号或分号，不能用残句、模型自写的同名说明或重复项抵账。"""
    marker = "按本例情况已去除："
    note = after.get("notApplicable")
    if not isinstance(note,str) or marker not in note:
        return set(), False
    if not closed.removal_note() or marker in str(before.get("notApplicable") or ""):
        return set(), True
    original = {h["name"]:h for h in before.get("herbs") or [] if isinstance(h,dict) and isinstance(h.get("name"),str)}
    retained = {h["name"] for h in after.get("herbs") or [] if isinstance(h,dict)
                and isinstance(h.get("name"),str) and h.get("role")=="君"}
    item = re.compile(r"([^（）；。\n]+)（((?:[^（）\n。]|（[^（）\n。]+）)+)）(?:，([^（）；。\n]+)改作君药)?(?=$|[；。\n])")
    seen = set()
    invalid = False
    for head in re.finditer(re.escape(marker), note):
        at = head.end()
        if head.start() and note[head.start()-1] not in "；。\n":
            invalid = True
        while True:
            match = item.match(note,at)
            if not match:
                invalid = True
                break
            name, reason, heir = match.groups()
            if (name not in original or norm(name) in seen or (heir and heir not in retained)
                    or not removal_reason_matches(name,reason,original,closed)):
                invalid = True
            else:
                seen.add(norm(name))
            at = match.end()
            if not note.startswith("；",at) or note.startswith(marker,at+1):
                break
            at += 1
    return seen, invalid


def duplicate_herb_row(row, catalog):
    """由原始字面量独立推出入口默认值，拒绝别名、错型、隐含改字和未知医嘱。"""
    allowed = {"name","dose","role","processing","isToxic","decoctionRequirement","targetKind",
               "targetRef","structureRole","function"}
    if not isinstance(row,dict) or set(row)-allowed:
        return None
    for name in ("name","dose","role","targetRef"):
        value = row.get(name)
        if not isinstance(value,str) or not value or value.strip()!=value:
            return None
    identity = catalog.get(row["name"],{})
    if (identity.get("autoResolvable") is not True or identity.get("canonicalName")!=row["name"]
            or identity.get("status")!="exact_standard_name" or row["role"] not in ("君","臣","佐","使")):
        return None
    grams = re.fullmatch(r"([0-9]+(?:\.[0-9]+)?)\s*(?:[gG]|克)",row["dose"])
    if not grams or not 0 < float(grams[1]) < float("inf") or len(row["dose"])>120:
        return None
    for key,limit in (("processing",120),("decoctionRequirement",200),("function",300)):
        value = row.get(key)
        if value is None and key != "function":
            continue
        if value is None and key not in row:
            continue
        if (not isinstance(value,str) or not value or value.strip()!=value or len(value)>limit or
                (key=="function" and len(value)<2)):
            return None
    if "isToxic" in row and type(row["isToxic"]) is not bool:
        return None
    result = {"processing":None, **row}
    if row["targetRef"]=="FORMULA_STRUCTURE":
        if row.get("structureRole") not in ("middle_jiao_support","harmonize","guide","temper"):
            return None
        kind = "formula_structure"
    elif re.fullmatch(r"P[1-9][0-9]?",row["targetRef"]) and row.get("structureRole") is None:
        kind = "pathogenesis_node"
        result["structureRole"] = None
    else:
        return None
    if row.get("targetKind",kind)!=kind:
        return None
    result["targetKind"] = kind
    return result


def prove_duplicate_herbs(delivered, merged, call, measurement, parse, closed, origin):
    """仅由已核验过采纳关系的原始网络调用取证。失败时保留所有原行，交原审核阻断。"""
    failed = (merged,None)
    rows = first_candidate(merged).get("herbs")
    final = first_candidate(delivered).get("herbs")
    if (not isinstance(rows,list) or not 2<=len(rows)<=50 or not isinstance(final,list)
            or not isinstance(call,dict) or call.get("part")!="prescribe" or call.get("stage")!="prescribe"
            or call.get("status")!=200 or call.get("failed") or call.get("replay")
            or call.get("finishReason") not in ("stop","tool_calls") or not isinstance(call.get("content"),str)
            or not isinstance(call.get("id"),str) or not call["id"] or measurement.get("pipeline")!="v2"
            or not measurement.get("sourceDigest") or measurement["sourceDigest"]!=closed.clinical_source_digest()
            or not closed.duplicate_herb_policy()):
        return failed
    def distinct(items):
        if len(dict(items))!=len(items):
            raise ValueError("ambiguous model keys")
        return dict(items)
    try:
        raw = json.loads(call["content"],object_pairs_hook=distinct)
    except ValueError:
        return failed
    candidate = raw.get("candidate") if isinstance(raw,dict) else None
    if (not isinstance(candidate,dict) or {"formula","candidates","herbs","medicines","药味"}.intersection(raw)
            or {"medicines","药味"}.intersection(candidate) or
            wire_hash(candidate.get("herbs"))!=wire_hash(rows)):
        return failed
    rank = {"君":4,"臣":3,"佐":2,"使":1}
    slots, winners, steps, normalized = {}, [], [], []
    catalog = closed.identity_catalog()
    for index,row in enumerate(rows):
        checked = duplicate_herb_row(row,catalog)
        if checked is None:
            return failed
        normalized.append(checked)
        name = row["name"]
        if name not in slots:
            slots[name] = len(winners)
            winners.append(index)
            continue
        slot = slots[name]
        prior = winners[slot]
        first = rows[prior]
        if (any(row.get(k)!=first.get(k) for k in ("name","dose","processing","decoctionRequirement","isToxic"))
                or (row["targetRef"]!=first["targetRef"] and "FORMULA_STRUCTURE" not in (row["targetRef"],first["targetRef"]))):
            return failed
        if rank[row["role"]]>rank[first["role"]]:
            winners[slot] = index
        steps.append({"prior":prior,"index":index,"slot":slot,"kept":winners[slot]})
    if not steps or len(winners)!=len(final):
        return failed
    # 交付端可另带合同定义的核验、证据与展示字段，未知列不可藏第二份医嘱。
    public_fields = {"name","dose","role","processing","decoctionRequirement","isToxic","targetKind","targetRef",
                     "structureRole","function","prescriptionRole","targetPathogenesis","verificationTier",
                     "doseSource","verificationReasons","evidence"}
    for kept,shown in zip(winners,final):
        expected = normalized[kept]
        if (not isinstance(shown,dict) or set(shown)-public_fields or "processing" not in shown
                or type(shown.get("isToxic")) is not bool
                or shown["isToxic"] is not expected.get("isToxic",False)
                or any(shown.get(k)!=expected.get(k) for k in ("name","dose","processing","decoctionRequirement",
                       "targetRef","targetKind","structureRole","role","function"))):
            return failed
    # Python 中 True == 1；序列化后比较所有键、类型、值和下标，不能只验证重演的最终数组。
    expected = {"digest":wire_hash(rows),"normalized":normalized,"winners":winners,"steps":steps}
    try:
        replay = parse([{"stage":"m04_duplicate_herbs","content":rows,"pipeline":"v2"}])
    except (OSError, subprocess.CalledProcessError, ValueError):
        return failed
    if json.dumps(replay,sort_keys=True)!=json.dumps([expected],sort_keys=True):
        return failed
    projected = copy.deepcopy(merged)
    retained = [rows[i] for i in winners]
    first_candidate(projected)["herbs"] = retained
    # 逐句索引只看胜出行，同时把索引还原到原稿位置，后续药味即使没有重复也可能已移位。
    for path in list(origin):
        if isinstance(path,tuple) and path[:2]==("candidate","herbs"):
            del origin[path]
    for path,_,_ in leaves(retained):
        origin[("candidate","herbs",*path)] = (call["id"],("candidate","herbs",winners[path[0]],*path[1:]))
    return projected, {"call":call["id"],"digest":expected["digest"],"winners":winners,"steps":steps,
                       "rawRows":[wire_hash(row) for row in rows],"deliveredRows":[wire_hash(row) for row in final]}


def review_herbs(delivered, merged, violations, closed):
    """药味只许减不许加；减掉的每一味都要记在「按本例情况已去除：…」里，记了去除的不得仍在药味表。返回改动是否已记账。"""
    after = first_candidate(delivered)
    names = lambda c: {norm(h["name"]) for h in c.get("herbs") or [] if isinstance(h, dict) and isinstance(h.get("name"), str)}
    before_names, after_names = names(first_candidate(merged)), names(after)
    recorded, invalid_note = recorded_removals(first_candidate(merged), after, closed)
    problems = {
        "prescribe.herbs.removalInvalid": int(invalid_note),
        "prescribe.herbs.added": len(after_names - before_names),
        "prescribe.herbs.removalUnrecorded": len(before_names - after_names - recorded),
        "prescribe.herbs.recordedStillPresent": len(recorded & after_names),
    }
    # 名称集合会吞掉重复行，且无法发现同名加量。没有逐味减量凭据时两种方向都留给复核。
    original = first_candidate(merged).get("herbs") or []
    delivered_rows = after.get("herbs") or []
    for name in before_names | after_names:
        rows = [h for h in delivered_rows if isinstance(h,dict) and isinstance(h.get("name"),str) and norm(h["name"])==name]
        sources = [h for h in original if isinstance(h,dict) and isinstance(h.get("name"),str) and norm(h["name"])==name]
        if len(rows)>1:
            problems["prescribe.herbs.duplicate"] = problems.get("prescribe.herbs.duplicate",0)+len(rows)-1
        if len(sources)>1:
            problems["prescribe.herbs.ambiguous"] = problems.get("prescribe.herbs.ambiguous",0)+1
        if len(rows)==len(sources)==1:
            for k in ("dose","processing"):
                if (rows[0].get(k) or None)!=(sources[0].get(k) or None):
                    problems["prescribe.herbs."+k] = problems.get("prescribe.herbs."+k,0)+1
    for name, count in problems.items():
        if count:
            violations[name] += count
    return not any(problems.values())

# ── trace 归属 ────────────────────────────────────────────────────────────────
def parse_rows(inputs):
    return json.loads(subprocess.check_output(["node", os.path.join(HERE, "g5-parse.mjs")], cwd=ROOT,
                                              input=json.dumps(inputs, ensure_ascii=False).encode()))

def prescription_chain(receipt, entries):
    """只按本例胜出原文和顺序唯一的补丁取证。不能从落选稿或归一后相同的文字猜初稿。"""
    source = receipt.get("source")
    if (not isinstance(source, dict) or set(source) not in ({"initial","steps"}, {"initial","normalized","steps"},
                                                           {"initial","normalized","steps","precautionDrops"})
            or "fields" in receipt or type(receipt.get("t")) is not int):
        return None
    steps = source["steps"]
    if not isinstance(steps, list) or len(steps) > 2 or (not steps and "normalized" not in source):
        return None
    if "normalized" in source and (not isinstance(source["normalized"],str)
            or not re.fullmatch("[a-f0-9]{64}", source["normalized"]) or source["initial"] == source["normalized"]):
        return None
    pool = [e for e in entries if not e.get("decision") and e.get("part") == "prescribe"
            and e.get("finishReason") in ("stop", "tool_calls") and type(e.get("t")) is int and e["t"] <= receipt["t"]]

    def unique(digest, after):
        hits = [e for e in pool if sha(e["content"]) == digest and e["t"] >= after]
        return hits[0] if len(hits) == 1 else None

    first = unique(source["initial"], 0)
    if (not first or not isinstance(first["value"].get("candidate"), dict)
            or first.get("normalization") != source.get("normalized")):
        return None
    drafts = [first]
    replay = {"stage":"m04_repair", "content":first["content"], "fields":[]}
    if "normalized" in source:
        replay["normalized"] = source["normalized"]
    for step in steps:
        if not isinstance(step, dict) or set(step) != {"base","patch","result","doseIndex"}:
            return None
        prior = drafts[-1]
        patch = unique(step["patch"], prior["t"])
        if not patch or patch["id"] <= prior["id"]:
            return None
        i = step["doseIndex"]
        if i is not None and (type(i) is not int or i < 0):
            return None
        drafts.append(patch)
        replay["fields"].append({**step, "response":patch["content"], "model":patch.get("model")})
    if (steps[-1]["result"] if steps else source["initial"]) != receipt.get("digest"):
        return None
    return replay, drafts


M04_ARRAYS = (("modifications",), ("patentAndWestern",), ("nonPharma","tcmTreatments"))


def m04_care_shadow(raw):
    """调护双写只认一份完整对象。保留数组顺序、原字符串与 JSON 类型。"""
    primary, extra = raw["nonPharma"], raw["candidate"]["nonPharma"]
    required = {"diet", "lifestyle", "emotion", "tcmTreatments", "precautions"}
    fields = required | {"exercise"}
    if (not isinstance(primary, dict) or not isinstance(extra, dict)
            or fields.intersection(raw) or fields.intersection(raw["candidate"])):
        return None
    selected = primary or extra
    if (not required <= selected.keys() <= fields
            or any(not isinstance(selected[k],str) or not selected[k] for k in ("diet","lifestyle","emotion"))
            or any(not isinstance(selected[k],list) for k in ("precautions","tcmTreatments"))):
        return None
    if not primary:
        return "lifted_m04_nonempty_object:nonPharma"
    if not extra:
        return "removed_m04_empty_shadow:nonPharma"
    if json.dumps(primary, sort_keys=True) == json.dumps(extra, sort_keys=True):
        return "removed_m04_identical_shadow:nonPharma"
    return None


def m04_array_shadows(raw):
    """独立从原稿识别双写位置。非空对非空即使逐字一致也没有唯一来源。"""
    candidate = raw.get("candidate")
    if not isinstance(candidate,dict):
        return {}
    shadows = {}
    if "nonPharma" in raw and "nonPharma" in candidate:
        shadows["nonPharma"] = (m04_care_shadow(raw), ("nonPharma",), ("candidate","nonPharma"))
    for path in M04_ARRAYS:
        field = path[-1]
        if len(path) == 1:
            standard, misplaced = path, ("candidate",field)
        else:
            standard = path if "nonPharma" in raw else ("candidate",*path)
            misplaced = (field,)
        left, right = lookup(raw,standard[:-1]), lookup(raw,misplaced[:-1])
        if not isinstance(left,dict) or field not in left or field not in right:
            continue
        a, b = left[field], right[field]
        tag = None
        if isinstance(a,list) and isinstance(b,list) and not (a and b):
            tag = ("lifted_m04_nonempty_array:" if b else "removed_m04_empty_shadow:") + field
        shadows[field] = (tag, standard, misplaced)
    return shadows


def unresolved_m04_rows(choice, drafts):
    """只报可唯一定位的原稿。未重建的行逐项记缺证，不把整组错位算成逐行合法删除。"""
    matches = drafts
    if choice is not None:
        source = choice.get("source")
        initial = source.get("initial") if isinstance(source,dict) else choice.get("digest")
        matches = [d for d in drafts if d.get("finishReason") in ("stop","tool_calls") and sha(d["content"]) == initial]
    if len(matches) != 1 or not isinstance(matches[0].get("value"),dict):
        return []
    draft, = matches
    raw = draft["value"]
    rows = []
    for field, (tag, standard, misplaced) in m04_array_shadows(raw).items():
        for path in (standard,misplaced):
            items = lookup(raw,path)
            if isinstance(items,list):
                rows.extend({"call":draft["id"],"path":path,"index":index,"digest":wire_hash(item),
                             "reason":"unverified" if tag else "conflict"} for index,item in enumerate(items))
        if not any(row["path"][-1] == field for row in rows):
            rows.append({"call":draft["id"],"path":misplaced,"reason":"unverified" if tag else "conflict"})
    return rows


def original_m04_path(raw, path):
    # 唯一允许的归位与 canonicalizeM04ProposalEnvelope 相同。根上的调护字段可来自提前闭合。
    if path[0] == "nonPharma" and raw.get("nonPharma") == {} and raw["candidate"].get("nonPharma"):
        return ("candidate", *path)
    if path[0] == "nonPharma" and len(path) > 1 and path[1] in raw:
        existing = raw.get("nonPharma", raw["candidate"].get("nonPharma"))
        if not isinstance(existing,dict) or path[1] not in existing:
            return path[1:]
    if path[0] in ("modifications","nonPharma","patentAndWestern") and path[0] not in raw and path[0] in raw["candidate"]:
        return ("candidate", *path)
    return path


def replayed_prescription(receipt, drafts, parsed, *, pipeline=None):
    """以 JS 实际拼出的工作副本核对交付。每一句另回到未清洗的调用及原行，不能从补值取证。"""
    source, first = receipt["source"], drafts[0]
    if (not isinstance(parsed, dict) or parsed.get("digest") != receipt["digest"]
            or parsed.get("normalized") != source.get("normalized") or not isinstance(parsed.get("value"), dict)):
        return None
    value = parsed["value"]
    if (not isinstance(value.get("candidate"), dict)
            or any(k in value["candidate"] for k in ("modifications","nonPharma","patentAndWestern"))
            or (source["steps"] and wire_hash(value) != receipt["digest"])):
        return None
    raw = first["value"]
    shadows = m04_array_shadows(raw)
    if shadows and (pipeline != "v2" or "normalized" not in source):
        return None
    if "nonPharma" in shadows:
        tag, standard, misplaced = shadows["nonPharma"]
        selected = lookup(raw, misplaced if not raw["nonPharma"] else standard)
        if not tag or wire_hash(selected) != wire_hash(value.get("nonPharma")):
            return None
    kept, drops = {}, []
    if "normalized" in source:
        groups = parsed.get("rows")
        paths = M04_ARRAYS
        precaution_path = ("nonPharma", "precautions")
        initial = lookup(raw, precaution_path)
        actual = lookup(value, precaution_path)
        if isinstance(initial, list) and isinstance(actual, list) and len(initial) > len(actual):
            if (pipeline != "v2" or len(initial)<=6 or len(actual)>6
                    or any(not isinstance(s, str) or not s.strip() for s in initial)
                    or "precautions" in raw or "nonPharma" in raw["candidate"] or "precautions" in raw["candidate"]):
                return None
            paths = (*paths, precaution_path)
        elif "precautionDrops" in source:
            return None
        if not isinstance(groups, dict) or set(groups) != {a[-1] for a in paths}:
            return None
        for path in paths:
            proof = groups[path[-1]]
            before_path = original_m04_path(raw,path)
            expected_keys = {"kept","dropped"}
            if path[0] == "nonPharma" and "nonPharma" in shadows:
                if not isinstance(proof,dict) or proof.get("careShadow") != shadows["nonPharma"][0]:
                    return None
                expected_keys.add("careShadow")
            if path[-1] in shadows:
                tag, standard, misplaced = shadows[path[-1]]
                if (not tag or not isinstance(proof,dict) or proof.get("shadow") != tag
                        or (len(path) == 2 and path[-1] in value)):
                    return None
                expected_keys.add("shadow")
                before_path = misplaced if lookup(raw,misplaced) else standard
            before = lookup(raw,before_path)
            after = lookup(value,path)
            if before is None:
                before = []
            if (not isinstance(before,list) or not isinstance(after,list) or not isinstance(proof,dict)
                    or set(proof) != expected_keys or not isinstance(proof["kept"],list)
                    or not isinstance(proof["dropped"],list) or len(proof["kept"]) != len(after)
                    or any(type(i) is not int for i in proof["kept"])
                    or proof["kept"] != sorted(set(proof["kept"]))):
                return None
            kept[path] = (before_path,proof["kept"])
            indices = proof["kept"].copy()
            discarded = proof["dropped"]
            allowed = {"max_items","schema"}
            if path == precaution_path:
                if (any(not 0<=i<len(before) for i in indices) or after!=[before[i] for i in indices]
                        or not discarded or any(not isinstance(r,dict) for r in discarded)):
                    return None
                if "precautionDrops" in source:
                    # 回执只在这里与重算结果相遇，不能向 JS 透露要删哪一行。
                    if (json.dumps(source["precautionDrops"],sort_keys=True)!=json.dumps(discarded,sort_keys=True)
                            or [r.get("index") for r in discarded]!=[i for i in range(len(before)) if i not in indices]):
                        return None
                    allowed = PRECAUTION_SAFETY_REASONS | {"max_items"}
                else:
                    # 旧稿只有前六条可重建，即使今天能推断安全原因也不能补签。仍按丢失阻断。
                    if indices!=list(range(6)):
                        return None
                    discarded = [{**r,"reason":"max_items"} for r in discarded]
                    allowed = {"max_items"}
            for row in discarded:
                if (not isinstance(row,dict) or set(row) != {"reason","index","digest"}
                        or not isinstance(row["reason"],str) or row["reason"] not in allowed or type(row["index"]) is not int
                        or not 0 <= row["index"] < len(before) or row["digest"] != wire_hash(before[row["index"]])):
                    return None
                indices.append(row["index"])
                drops.append({**row,"path":before_path,"call":first["id"]})
            if sorted(indices) != list(range(len(before))):
                return None
    candidate = first
    for step, patch in zip(source["steps"],drafts[1:],strict=True):
        if step["doseIndex"] is None:
            candidate = patch
    sources = {}
    for path, text, _ in leaves(value):
        # 剂量修复不影响任一叙述字段。角色尾字、编号和数值单位按入口归一，只用于结构核对。
        if (sig(path) in {("herbs","dose"),("herbs","role"),("modifications","dose"),
                          ("modifications","textbookEntry"),("decoction","doseCount")}):
            continue
        call = candidate if path[0] == "candidate" else first
        original = path
        if "normalized" in source and path[0] != "candidate":
            for prefix, (before_path,indices) in kept.items():
                if path[:len(prefix)] == prefix:
                    pos = len(prefix)
                    if len(path) <= pos or type(path[pos]) is not int or not 0 <= path[pos] < len(indices):
                        return None
                    original = (*before_path,indices[path[pos]],*path[pos+1:])
                    break
            else:
                original = original_m04_path(raw, original)
        if lookup(call["value"],original) != text:
            return None
        sources[path] = (call["id"],original)
    return {**first, "value":value, "_scoped":sources, "_candidate_id":candidate["id"], "_ingress":drops, "_original":raw,
            "_draft_ids":[draft["id"] for draft in drafts]}


def western_request_position(call, measurement):
    """旧版辨证回执没有进程号或请求号。只核验实测网络清单，绝不补签这两项。"""
    session = measurement.get("processSession")
    manifest = measurement.get("traceRequests")
    if (measurement.get("pipeline") != "v2" or not isinstance(session,str) or not re.fullmatch("[a-f0-9]{32}",session)
            or call.get("processSession") != session or call.get("replay") or call.get("stream") is not False
            or type(call.get("t")) is not int or not isinstance(manifest,list)):
        return None
    positions = [i for i, row in enumerate(manifest) if isinstance(row,dict) and row.get("id")==call["id"]]
    if len(positions)==1 and manifest[positions[0]].get("stage")=="diagnose":
        return positions[0]
    return None


def western_transport(call, measurement):
    if (western_request_position(call,measurement) is None or "task" not in call
            or not isinstance(call.get("model"),str) or not call["model"].strip()
            or not isinstance(call.get("sections"),list) or not str(call.get("sys","")).startswith(
                ("你是中医 CDSS AI Agent", "你是门诊 CDSS 的西医诊断"))):
        return None
    if call["task"] not in (None,"m03_western","submit_m03_western"):
        return None
    expected = "tool_calls" if call["task"]=="submit_m03_western" else "stop"
    if call.get("finishReason") != expected:
        return None
    halves = [r[0] for r in call["sections"] if isinstance(r,list) and len(r)==2
              and isinstance(r[0],str) and r[0].startswith("并行分工·")]
    if halves != ["并行分工·西医半"]:
        return None
    return {"task":call["task"], "model":call["model"]}


def western_candidate(rows,receipt):
    """只接受生产读法重算的唯一入口。清洗稿的同文调用、原稿与清洗稿同文也不能猜。"""
    if type(receipt.get("t")) is not int:
        return None
    matches = [r for r in rows if r.get("_western") and not r.get("decision")
               and r.get("part")=="western" and r["t"]<=receipt["t"]
               and r["reviewInput"].get("digest")==receipt.get("digest")]
    if len(matches)!=1:
        return None
    call, = matches
    review = call["reviewInput"]
    raw, value = call["value"],review.get("value")
    repairs, relocated = review.get("repairs"),review.get("relocated")
    if (not isinstance(raw,dict) or not isinstance(value,dict) or wire_hash(value)!=receipt.get("digest")
            or not isinstance(repairs,list) or not all(isinstance(r,str) for r in repairs)
            or not isinstance(relocated,list) or not all(isinstance(p,str) for p in relocated)):
        return None
    # 精确还原合法归位。目的位置必须空缺，绝不将整栏删除、截断或增写当成归位。
    original = json.loads(json.dumps(raw))
    moved = {}
    if "lifted_m03_western_management" in repairs:
        nested = lookup(original,("westernDiagnosis","management"))
        if ("management" in original or not isinstance(nested,dict)
                or not set(nested) <= {"redFlagLoop","mustCollect","followupSafetyNet"}
                or wire_hash(nested)!=wire_hash(value.get("management"))):
            return None
        original["management"] = original["westernDiagnosis"].pop("management")
        moved[("management",)] = ("westernDiagnosis","management")
    for tag in relocated:
        path = tuple(tag.split("."))
        if path[:-1] not in (("westernDiagnosis",),("westernDiagnosis","primary"),("management",)):
            return None
        if path[:-1]==("management",):
            original.setdefault("management",{})
        target = lookup(original,path[:-1])
        if not isinstance(target,dict) or path[-1] in target or path[-1] not in original:
            return None
        target[path[-1]] = original.pop(path[-1])
        moved[path] = (path[-1],)
    # 对比模型实际写出的每个值。只记录真实删除的键和数组下标，任何未解释的
    # 新增、改字、调序均不能建立采纳关系。删项只作归因，候选仍阻断。
    drops = []
    def compare(before,after,path=()):
        if type(before) is not type(after):
            return False
        if isinstance(before,dict):
            if not after.keys() <= before.keys():
                return False
            for field,item in before.items():
                if field not in after:
                    drops.append({"path":[*path,field],"digest":wire_hash(item)})
                elif not compare(item,after[field],(*path,field)):
                    return False
            return True
        if isinstance(before,list):
            for i in range(len(after),len(before)):
                drops.append({"path":[*path,i],"digest":wire_hash(before[i])})
            return len(after)<=len(before) and all(compare(item,after[i],(*path,i)) for i,item in enumerate(before[:len(after)]))
        return before==after
    if not compare(original,value):
        return None
    sources = {}
    for path,text,_ in leaves(value):
        origin = next((src+path[len(dst):] for dst,src in moved.items() if path[:len(dst)]==dst),path)
        if lookup(raw,origin)!=text:
            return None
        if origin!=path:
            sources[path] = (call["id"],origin)
    return {**call,"value":value,"digest":receipt["digest"],"_scoped":sources,"_western_drops":drops,
            "_western_raw_digest":wire_hash(raw)}


def review_candidate(rows, receipt):
    """原稿摘要优先。只以同次调用重算的唯一核对输入解释回执，原始证据永不改写。"""
    if receipt["part"] != "tcm":
        return None
    eligible = [r for r in rows if not r.get("decision") and r.get("part") == "tcm" and r["t"] <= receipt["t"]]
    if any(r["digest"] == receipt["digest"] for r in eligible):
        return None
    matches = [r for r in eligible if r.get("finishReason") == "stop" and isinstance(r.get("reviewInput"), dict)
               and r["reviewInput"]["digest"] == receipt["digest"]]
    if len(matches) == 1:
        return {**matches[0], **matches[0]["reviewInput"]}
    return None


def trace_scope(measurements, captured):
    """带采集元数据的实测组须逐次对齐网络请求。包括未采纳、未成功的调用，但不据此选稿。"""
    if not any(any(name in m for name in ("processSession", "traceRequests", "sourceDigest", "pipelineDigest"))
               for m in measurements.values()):
        # 旧档案没有采集清单。正式固定集另有 matchesFixedRow 强制要求进程和代码摘要。
        return True
    expected = {}
    for key, m in measurements.items():
        session = m.get("processSession")
        manifest = m.get("traceRequests")
        if (not isinstance(session, str) or not re.fullmatch("[a-f0-9]{32}",session)
                or not isinstance(manifest,list) or not manifest):
            return False
        for row in manifest:
            if not isinstance(row, dict):
                return False
            ident, stage = row.get("id"), row.get("stage")
            if (not isinstance(ident,str) or not ident or ident in expected
                    or stage not in ("question","red-flags","diagnose","prescribe","assess")):
                return False
            expected[ident] = (key, stage, session)
    if expected.keys() != captured.keys():
        return False
    for ident, (key, stage, session) in expected.items():
        call = captured[ident]
        if (type(call.get("run")) is not int or call["run"] != 1 or call.get("key") != key
                or call.get("stage") != stage or call.get("processSession") != session
                or (measurements[key].get("forceFresh") is True and call.get("replay"))):
            return False
    return True


def index_trace(trace_dir, parse=parse_rows, *, captured=None, pipelines=None, measurements=None):
    # 每个目录只读一遍，避免 164 份病历重复解析数千条 trace。
    pipelines = pipelines or {}
    measurements = measurements or {}
    calls = collections.defaultdict(list)
    entries = []
    patches = collections.defaultdict(list)
    for f in sorted(Path(trace_dir).glob("*.json")):
        d = json.load(open(f))
        for key in ("_scoped", "_candidate_id", "_repaired", "_ingress", "_original", "_draft_ids", "normalization", "decision", "reviewInput", "_western", "_western_drops"):
            d.pop(key, None)
        d["id"] = os.path.splitext(os.path.basename(f))[0]
        if captured is not None:
            meta = {name:d.get(name) for name in ("key","run","stage","processSession","replay")}
            captured[d["id"]] = meta
            # 包含未解析的调用。不能靠换提示前缀或让重复原文解析失败来制造唯一来源。
            if (d.get("stage") == "prescribe" and d.get("status") == 200 and not d.get("failed") and not d.get("replay")
                    and d.get("finishReason") in ("stop","tool_calls") and isinstance(d.get("content"),str) and d["content"]):
                meta["draft"] = sha(d["content"])
        if (type(d.get("run")) is int and d["run"]==1 and d.get("status")==200 and not d.get("failed")
                and d.get("stage") in ("prescribe","assess") and not d.get("replay")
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
        if (type(d.get("run")) is not int or d["run"] != 1 or d.get("status") != 200
                or d.get("failed") or d.get("stage") not in ("diagnose","prescribe")):
            continue
        prompt = str(d.get("sys", ""))
        if d["stage"] == "prescribe" and prompt.startswith("你是门诊用药候选规划器"):
            calls[d["key"]].append({**d,"part":"medicine_planner"})
            continue
        part = next((kind for kind,start in SUPPLEMENT_PROMPTS.items() if prompt.startswith(start)), None)
        if d["stage"] == "prescribe" and part:
            if d.get("finishReason") == "stop" and isinstance(d.get("content"), str):
                try:
                    plan = json.loads(d["content"])
                except ValueError:
                    continue
                if isinstance(plan,dict) and isinstance(plan.get("rows"),list):
                    calls[d["key"]].append({**d,"part":part,"digest":sha(d["content"]),"value":plan["rows"]})
            continue
        if (prompt.startswith("你是中医CDSS辨病辨证结果的修订器") and d.get("stage")=="diagnose"
                and d.get("finishReason")=="stop" and isinstance(d.get("content"),str)):
            patches[d["key"],sha(d["content"])].append(d)
            continue
        revision = prompt.startswith("你在修一份中药候选处方")
        if revision or prompt.startswith(("你是中医 CDSS AI Agent", "你是中医CDSS的辨病辨证模块", "你是门诊 CDSS 的西医诊断", "你为医生写一份候选处方")):
            entries.append({**d, "revision":revision, "v2":not prompt.startswith("你是中医 CDSS AI Agent")})
    if entries:
        inputs = [{k:d[k] for k in ("stage","content","revision","finishReason") if k in d} for d in entries]
        for request, d in zip(inputs, entries):
            if d["stage"] == "prescribe":
                request["pipeline"] = pipelines.get(d["key"])
            elif d["stage"] == "diagnose":
                request["pipeline"] = pipelines.get(d["key"])
                transport = western_transport(d,measurements.get(d["key"],{}))
                if transport:
                    request["westernTransport"] = transport
        parsed = parse(inputs)
        if len(parsed) != len(entries):
            raise ValueError("incomplete G5 parse")
        for d, result, request in zip(entries, parsed, inputs):
            if result is not None:
                if result.get("part")=="western" and pipelines.get(d["key"])=="v2":
                    measurement = measurements.get(d["key"],{})
                    if "westernTransport" in request:
                        if not isinstance(result.get("reviewInput"),dict):
                            continue
                        d["_western"] = True
                    elif "traceRequests" in measurement or "processSession" in measurement:
                        continue
                calls[d["key"]].append({**d, **result})
    pending = []
    repairs = []
    for f in sorted((Path(trace_dir) / "decisions").glob("*.json")):
        d = json.load(open(f))
        # 合并结果与字段来源必须从原稿重算，决策文件没有这两项的签发权。
        d.pop("merged", None)
        d.pop("_scoped", None)
        d.pop("_repaired", None)
        stage = {"tcm":"diagnose","western":"diagnose","prescribe":"prescribe","medicine_plan":"prescribe",AUTHOR:"prescribe",TOPUP:"prescribe","revision":"prescribe","followup":"assess"}.get(d.get("part"))
        if type(d.get("run")) is not int or d["run"] != 1 or not stage or d.get("stage") != stage:
            raise ValueError("invalid G5 decision")
        fields = d.get("fields")
        if (d["part"] in ("tcm","western") and isinstance(fields,list) and fields
                and all(isinstance(field,str) and field.strip() for field in fields)
                and len(set(fields)) == len(fields) and isinstance(d.get("source"),str)):
            # 与 selected_calls 的取舍一致。用本次底稿到本次回执的时间窗选出唯一修订回复。
            # 不能让同一病例稍后发出的相同回包覆盖已采用稿，也不能在两份同文间猜调用编号。
            measured = d["part"]=="western" and any(c.get("_western") for c in calls[d["key"]])
            if measured:
                initial = western_candidate(calls[d["key"]],d)
            else:
                initial = max((c for c in calls[d["key"]] if c["part"] == d["part"] and not c.get("decision")
                               and c["digest"] == d["digest"] and c["t"] <= d["t"]), key=lambda c:c["t"], default=None)
                if not initial:
                    initial = review_candidate(calls[d["key"]], d)
            matching = [p for p in patches.get((d["key"], d["source"]), ())
                        if initial and type(p.get("t")) is int and initial["t"] <= p["t"] <= d["t"]]
            if len(matching) == 1:
                patch, = matching
                request = {"stage":"scoped","withPatch":True,"content":patch["content"],"base":initial["value"],"fields":d["fields"]}
                if measured:
                    measurement = measurements[d["key"]]
                    position = western_request_position(patch,measurement)
                    if (position is not None and position>western_request_position(initial,measurement)
                            and patch.get("model")==initial["model"] and "task" in patch and patch["task"] is None):
                        request.update(westernTransport=True,pipeline="v2",finishReason=patch["finishReason"])
                if not measured or request.get("westernTransport"):
                    pending.append((d,patch["id"],request))
        if d["part"] == "prescribe" and "source" in d:
            chain = prescription_chain(d, calls[d["key"]])
            if chain:
                chain[0]["pipeline"] = pipelines.get(d["key"])
                repairs.append((d, *chain))
        d["decision"] = True
        calls[d["key"]].append(d)
    if repairs:
        results = parse([request for _, request, _ in repairs])
        for (receipt, request, drafts), parsed in zip(repairs, results, strict=True):
            adopted = replayed_prescription(receipt, drafts, parsed, pipeline=request["pipeline"])
            if adopted is not None:
                receipt["_repaired"] = adopted
    if pending:
        result = parse([request for _,_,request in pending])
        for (receipt,patch_id,request), parsed in zip(pending,result,strict=True):
            if not isinstance(parsed, dict) or not isinstance(parsed.get("patch"), dict):
                continue
            merged = parsed.get("merged")
            # 解析器按字段并回后再独立比一遍：非目标字段与底稿逐叶相同，且确有改动。
            if isinstance(merged, dict) and scoped_merge_valid(request["base"], merged, request["fields"]):
                sources = scoped_sources(request["base"], merged, parsed["patch"], patch_id)
                if sources is not None:
                    receipt["merged"] = merged
                    receipt["_scoped"] = sources
    for rows in calls.values():
        rows.sort(key=lambda d: d.get("t", 0))
    return calls

def prescription_adoption_issue(key, measurement, captured, calls, selected):
    """重算本次正常交付的来源。主稿、清洗稿和定向拼接分别核对原始调用，不采信回执自报编号。"""
    decisions = [r for r in calls if r.get("decision") and r.get("part") == "prescribe"]
    if len(decisions) != 1:
        return "missing" if not decisions else "multiple"
    choice, = decisions
    if (choice.get("key") != key or type(choice.get("run")) is not int or choice["run"] != 1
            or choice.get("stage") != "prescribe" or not isinstance(measurement,dict)):
        return "scope"
    session = measurement.get("processSession")
    if (not isinstance(session,str) or not re.fullmatch("[a-f0-9]{32}",session)
            or choice.get("processSession") != session):
        return "session"
    claim = choice.get("callIds")
    if (not isinstance(claim,list) or not claim or any(not isinstance(i,str) or not i for i in claim)
            or len(set(claim)) != len(claim)):
        return "callIds"
    if len(selected) != 1 or selected[0].get("part") != "prescribe":
        return "unmatched"
    draft, = selected
    if "source" in choice:
        if choice.get("_repaired") is not draft:
            return "unmatched"
        # _repaired 只由 index_trace 中的逐步重放生成。每一轮都来自实际截获的原始响应。
        source = choice["source"]
        digests = [source["initial"], *(step["patch"] for step in source["steps"])]
        ids = draft["_draft_ids"]
    else:
        digests = [choice["digest"]]
        ids = [draft["id"]]
    if ids != claim or len(digests) != len(ids):
        return "callIds"
    manifest = measurement.get("traceRequests")
    if not isinstance(manifest,list) or not manifest:
        return "manifest"
    eligible = collections.defaultdict(list)
    sequence = []
    for item in manifest:
        if not isinstance(item,dict):
            return "manifest"
        if item.get("stage") != "prescribe":
            continue
        ident = item.get("id")
        if not isinstance(ident,str) or not ident or ident not in captured:
            return "manifest"
        trace = captured[ident]
        if (trace.get("key") != key or trace.get("stage") != "prescribe" or type(trace.get("run")) is not int or
                trace["run"] != 1 or trace.get("processSession") != session or trace.get("replay")):
            return "scope"
        if trace.get("draft"):
            eligible[trace["draft"]].append(ident)
        if ident in ids:
            sequence.append(ident)
    if sequence != ids:
        return "manifest"
    if any(eligible.get(h) != [i] for h,i in zip(digests,ids)):
        return "rawCall"
    return None


def selected_calls(entries, missing, *, pipeline=None, unresolved=None, western_audit=None):
    rows = [d for d in entries if not d.get("decision")]
    receipts = [d for d in entries if d.get("decision")]
    # 已拒绝的修复稿也可能符合 schema。主稿不按请求时间、交付相似度或单个药味猜测。
    prescriptions = [d for d in rows if d["part"] == "prescribe"]
    choices = [d for d in receipts if d["part"] == "prescribe"]
    if choices or prescriptions:
        rows = [d for d in rows if d["part"] != "prescribe"]
        receipts = [d for d in receipts if d["part"] != "prescribe"]
        shadow_rows = []
        if len(choices)==1 and "_repaired" not in choices[0]:
            shadow_rows = unresolved_m04_rows(choices[0],prescriptions)
        elif not choices and pipeline=="v2" and len(prescriptions)==1:
            shadow_rows = unresolved_m04_rows(None,prescriptions)
        if len(choices) > 1 or (not choices and len(prescriptions) > 1):
            missing["ambiguous.prescribe"] += 1
        elif shadow_rows:
            for row in shadow_rows:
                key = "ingressConflict" if row["reason"] == "conflict" else "ingressUnverified"
                missing["prescribe."+key+"."+row["path"][-1]] += 1
            if unresolved is not None:
                case_key = (choices or prescriptions)[0].get("key")
                unresolved.extend({"key":case_key,**row} for row in shadow_rows)
            missing["unmatched.prescribe"] += 1
        elif choices:
            choice = choices[0]
            matches = [d for d in prescriptions
                       if sha(d["content"]) == choice.get("digest") and d.get("finishReason") in ("stop", "tool_calls")]
            if ("fields" in choice or type(choice.get("t")) is not int
                    or any(type(d.get("t")) is not int or d["t"] > choice["t"] for d in prescriptions)):
                missing["unmatched.prescribe"] += 1
            elif "source" in choice:
                if "_repaired" in choice:
                    rows.append(choice["_repaired"])
                else:
                    missing["unmatched.prescribe"] += 1
            elif (len(matches) != 1 or matches[0].get("normalization")
                  or any(d.get("normalization") == choice.get("digest") for d in prescriptions)):
                # 旧回执仅写清洗稿摘要。若恰好等于另一调用的原文，无法区分旧回执和原稿胜出。
                missing["unmatched.prescribe"] += 1
            else:
                rows.append(matches[0])
        elif any(d.get("normalization") for d in prescriptions):
            missing["unmatched.prescribe"] += 1
        else:
            # 历史单稿只作诊断，不能据此声称采纳已核验。缺失取舍时绝不从同文调用中挑最后一次。
            rows.append(prescriptions[0])
    # 实测西医稿必须连同重算出的复核输入一起选。原稿恰好能读成某对象并不能
    # 证明它就是审阅的版本，也不能让未采纳的后续调用覆盖已签的管理建议。
    western = [d for d in rows if d.get("_western")]
    if western:
        choices = [d for d in receipts if d["part"]=="western"]
        rows = [d for d in rows if d["part"]!="western"]
        receipts = [d for d in receipts if d["part"]!="western"]
        choice = choices[0] if len(choices)==1 and pipeline=="v2" else None
        accepted = western_candidate(western,choice) if choice else None
        if not accepted:
            missing["ambiguous.western" if len(choices)>1 else "unmatched.western"] += 1
            # 旧版把整栏当未知键删除。只有从原稿移除该键就逐字命中旧签名时才
            # 单列这条缺证。不得借新版归位后的内容回填，也不产生任何逐句来源。
            for item in western:
                raw = item["value"]
                nested = lookup(raw,("westernDiagnosis","management"))
                if (choice and type(choice.get("t")) is int and item["t"]<=choice["t"] and "management" not in raw and isinstance(nested,dict)
                        and "lifted_m03_western_management" in item["reviewInput"].get("repairs",[])):
                    stripped = {**raw,"westernDiagnosis":{k:v for k,v in raw["westernDiagnosis"].items() if k!="management"}}
                    if wire_hash(stripped)==choice.get("digest"):
                        missing["western.managementRemoved"] += 1
                        if western_audit is not None:
                            western_audit.append({"key":item["key"],"call":item["id"],"verified":False,
                                "drops":[{"path":["westernDiagnosis","management"],"digest":wire_hash(nested)}]})
        else:
            drops = accepted["_western_drops"]
            if drops:
                missing["western.inputDropped"] += len(drops)
            requires_patch = "fields" in choice or "source" in choice
            if western_audit is not None:
                # 自由键名也可能带原文，报告只保留已知路径，其他路径写摘要。
                western_audit.append({"key":accepted["key"],"call":accepted["id"],
                    "verified":not drops and (not requires_patch or bool(choice.get("merged"))),
                    "raw":accepted["_western_raw_digest"],
                    "digest":choice["digest"],
                    "repairs":[r.split(":",1)[0] for r in accepted["reviewInput"]["repairs"]],
                    "drops":[{"path":row["path"] if row["path"]==["westernDiagnosis","management"] else wire_hash(row["path"]),
                              "digest":row["digest"]} for row in drops]})
            if requires_patch:
                if not choice.get("merged"):
                    missing["unmatched.scoped.western"] += 1
                else:
                    accepted["value"] = choice["merged"]
                    accepted["_scoped"].update(choice["_scoped"])
            rows.append(accepted)
    revisions = []
    for receipt in receipts:
        part = receipt["part"]
        matching = [d for d in rows if d["part"] == part and d["t"] <= receipt["t"]]
        selected = [d for d in matching if d["digest"] == receipt["digest"]]
        if not selected and pipeline == "v2":
            normalized = review_candidate(matching, receipt)
            if normalized:
                rows.append(normalized)
                selected = [normalized]
        if not selected:
            missing["unmatched." + part] += 1
            continue
        if part == "revision":
            fields = receipt.get("fields")
            if (not isinstance(fields, list) or not fields or len(set(fields)) != len(fields)
                    or not set(fields) <= {"modifications","formulaAnalysis","precautions"}):
                missing["invalid.revision.fields"] += 1
                continue
            revisions.append((selected[-1], fields))
        else:
            rows = [d for d in rows if d not in matching or d is selected[-1]]
            if "fields" in receipt or "source" in receipt:
                if not receipt.get("merged"):
                    missing["unmatched.scoped."+part] += 1
                else:
                    selected[-1]["value"] = receipt["merged"]
                    selected[-1]["_scoped"] = receipt["_scoped"]
    # 同一半有两份不同的有效候选时，缺少取舍记录就不能证明哪一份被采纳。
    for part in ("tcm","western"):
        # 两版都会用通用系统消息，v2 的模型身份不能靠消息前缀推断。
        if len({d["digest"] for d in rows if d["part"] == part and (pipeline == "v2" or d["v2"])}) > 1:
            missing["ambiguous." + part] += 1
    return [d for d in rows if d["part"] != "revision"], revisions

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

ORDINARY_COLLECTION = "补充影响辨证的病程、伴随表现及必要四诊"


RED_ROW = {"item":"急危重风险尚未排除", "reason":"急危重风险未排除，请先完成急诊或转诊评估；以下辨证供医生参考。",
           "affects":"辨证与治法待急诊评估后再确认。"}
RED_LOOP = "急危重风险未排除，请优先完成急诊或转诊评估；以下辨证与治法供医生参考。"
RED_REQUIRED = "完成急诊或转诊评估，排除急危重情况"


def red_boundary_proofs(d, parse, closed):
    """不用 M03 正文决定适用性。按同一病历重算红旗、处方权限和空稿得到的固定句。"""
    if not closed.red_boundary():
        return {}
    requests, rows = [], []
    for path in sorted(Path(d).glob("*.r1.json")):
        with open(path) as stream:
            out = json.load(stream)
        gate, dx, base = out.get("redFlags") or {}, out.get("diagnose") or {}, out.get("input")
        if (not isinstance(base, dict) or out.get("effectiveConversationRecorded") is not True
                or dx.get("status") != 200 or dx.get("errors") != [] or dx.get("ended") is not True or dx.get("reuse")
                or gate.get("status") != 200 or gate.get("gate") != "red_flag" or gate.get("formalAdoption") != "blocked"
                or not isinstance(gate.get("redFlags"),list) or not gate["redFlags"]):
            continue
        requests.append({"stage":"red_flag_boundary", "base":base})
        rows.append((out["key"], base, gate))
    proofs = parse(requests) if requests else []
    if not isinstance(proofs, list) or len(proofs) != len(rows):
        return {}
    result = {}
    for (key, base, gate), proof in zip(rows, proofs):
        if (isinstance(proof,dict) and proof.get("digest")==wire_hash(base) and proof.get("flags")==wire_hash(gate["redFlags"])
                and proof.get("row")==RED_ROW and proof.get("required")==RED_REQUIRED and proof.get("loop")==RED_LOOP
                and proof.get("mode") and all(gate.get(k)==proof.get(k) for k in ("mode","formalAdoption","gate"))):
            result[key] = proof
    return result


def red_boundary_sentences(out, delivered, merged, proof):
    """逐列要求整行首插，核对被保留的原稿，不给整栏或仅字面相似的句子授权。"""
    if (not proof or proof["digest"] != wire_hash(out["input"]) or
            lookup(delivered, ("overview","primarySyndromeResolution")) not in ("bounded","unresolved")):
        return {}
    found = {}
    def bind(path, message, label):
        for part in sentences(message):
            found[path, part.strip()] = ("m03.red."+label, 0)
    for section, field, prefix in (("pathogenesis","uncertainties",RED_ROW), ("management","mustCollect",RED_REQUIRED)):
        raw = lookup(merged, (section, field))
        if raw is None:
            raw = []
        if not isinstance(raw,list) or len(raw)>=12 or prefix in raw or lookup(delivered,(section,field)) != [prefix,*raw]:
            continue
        if field=="uncertainties":
            for name in ("item","reason"):
                bind("/pathogenesis/uncertainties/0/"+name, RED_ROW[name], name)
        else:
            bind("/management/mustCollect/0", RED_REQUIRED, "required")
    for field, token in (("redFlagLoop","loop"),("followupSafetyNet","followup")):
        prefix = proof.get(token)
        raw = lookup(merged, ("management",field))
        if raw is None:
            raw = ""
        if not isinstance(raw,str) or not isinstance(prefix,str) or not prefix or prefix in raw:
            continue
        expected = prefix + ("\n\n"+raw.strip() if raw.strip() else "")
        if lookup(delivered, ("management",field)) == expected:
            bind("/management/"+field, prefix, token)
    return found


AXIS_NOTICES = {
    "locationDifferentiation": ("病位依据需与本次病历原文逐项核对", "m03.axis.location"),
    "natureDifferentiation": ("病性依据需与本次病历原文核对", "m03.axis.nature"),
}


def axis_proofs(d, primary, parse, closed):
    """只认已采用稿确为 resolved、引文和条目未变且在本例原文中无法核实的降档。"""
    queue, expected = [], []
    for path in sorted(Path(d).glob("*.r1.json")):
        with open(path) as stream:
            out = json.load(stream)
        key, case = out.get("key"), out.get("input")
        result = out.get("diagnose") or {}
        if (not isinstance(case, dict) or out.get("effectiveConversationRecorded") is not True
                or result.get("status") != 200 or result.get("ended") is not True or result.get("errors") != []
                or result.get("reuse") or (out.get("measurement") or {}).get("pipeline") != "v2"):
            continue
        shown = result.get("structured") or {}
        for axis, (notice, label) in AXIS_NOTICES.items():
            node = lookup(shown, ("pathogenesis", axis))
            if not isinstance(node, dict) or node.get("resolutionReason") != notice or node.get("resolution") != "bounded":
                continue
            if not closed.axis_notice():
                continue
            missing = collections.Counter()
            calls, _ = selected_calls([dict(c) for c in primary.get(key, []) if c.get("stage") == "diagnose"],
                                      missing, pipeline="v2")
            if missing or not calls or any(c.get("finishReason") not in ("stop", "tool_calls") for c in calls):
                continue
            merged = {}
            for call in calls:
                merged.update(call["value"])
            source = lookup(merged, ("pathogenesis", axis))
            if not isinstance(source, dict) or source.get("resolution") != "resolved":
                continue
            bounded = {**source, "resolution": "bounded", "resolutionReason": notice}
            proof = {"digest": wire_hash([case, axis, source]), "notice": notice}
            # 默认引用属于服务端元数据，不能回填到原始模型稿或当作临床事实。
            # 原稿必须完全没有该键，且服务端流程复算、封闭模板和交付值三者逐项一致。
            if "evidence" not in source:
                if not closed.axis_default_evidence():
                    continue
                proof["defaultEvidence"] = {"evidenceLevel": "model_inference", "source": "本例四诊与病史推断", "confidence": "中"}
                bounded["evidence"] = proof["defaultEvidence"]
            elif lookup(source, ("evidence", "confidence")) == "高":
                bounded["evidence"] = {**source["evidence"], "confidence": "中"}
            if node != bounded:
                continue
            pointer = "/pathogenesis/" + axis + "/resolutionReason"
            queue.append({"stage": "axis_source", "base": case, "fields": [axis], "content": source})
            expected.append(((key, pointer, notice), label, proof))
    observed = parse(queue) if queue else []
    if not isinstance(observed, list) or len(observed) != len(expected):
        return {}
    return {identity: label for (identity, label, result), actual in zip(expected, observed) if result == actual}


def ordinary_collection_proofs(d, parse, closed):
    """只核普通补采首项。急诊、不完整追问、缺少输入或来源不匹配均不借此归属。"""
    pending, expected = [], []
    if not closed.ordinary_collection():
        return {}
    for path in sorted(Path(d).glob("*.r1.json")):
        with open(path) as stream:
            out = json.load(stream)
        base, gate, dx = out.get("input"), out.get("redFlags") or {}, out.get("diagnose") or {}
        shown = dx.get("structured") or {}
        items = lookup(shown, ("management", "mustCollect"))
        if (not isinstance(items, list) or not items or items[0] != ORDINARY_COLLECTION
                or items.count(ORDINARY_COLLECTION) != 1 or not 1 <= len(items) <= 12
                or lookup(shown, ("overview","primarySyndromeResolution")) not in ("bounded", "unresolved")
                or not isinstance(base, dict) or out.get("effectiveConversationRecorded") is not True
                or dx.get("status") != 200 or dx.get("ended") is not True or dx.get("errors") != [] or dx.get("reuse")
                or gate.get("status") != 200 or gate.get("gate") not in ("needs_information","ready")
                or gate.get("redFlags") != []):
            continue
        expected.append((out["key"], {"digest":wire_hash(base), "gate":gate["gate"], "notice":ORDINARY_COLLECTION}))
        pending.append(dict(stage="ordinary_collection", base=base))
    tested = parse(pending) if pending else []
    if not isinstance(tested, list) or len(tested) != len(pending):
        return {}
    return {key:proof for (key,proof),computed in zip(expected,tested) if computed == proof}


def verified_collection(out, delivered, merged, proof):
    if not proof or proof["digest"] != wire_hash(out["input"]):
        return False
    source = lookup(merged, ("management","mustCollect"))
    if (not isinstance(source,list) or len(source) >= 12 or ORDINARY_COLLECTION in source
            or not all(isinstance(v,str) and v.strip() == v and v for v in source)):
        return False
    return lookup(delivered, ("management","mustCollect")) == [ORDINARY_COLLECTION, *source]


def formula_label_job(out, merged, delivered):
    """只复算同一张方的原方后缀和自拟方约定。换方、剥名或删药后取得的身份须另核。"""
    prior = out.get("diagnose") or {}
    rows = lookup(delivered, ("formula","candidates"))
    if (prior.get("status") != 200 or prior.get("ended") is not True or prior.get("errors") != [] or prior.get("reuse")
            or out.get("effectiveConversationRecorded") is not True or (out.get("measurement") or {}).get("pipeline") != "v2"
            or not isinstance(rows,list) or len(rows) != 1 or "candidate" in delivered):
        return None
    overview = lookup(prior, ("structured","overview"))
    if not isinstance(overview,dict):
        return None
    base = {k:overview.get(k) for k in ("tcmDiseaseName","primarySyndrome","recommendedFormulaNames")}
    shown = delivered.get("overview")
    if not isinstance(shown,dict) or any(shown.get(k) != v for k,v in base.items()):
        return None
    before, after = first_candidate(merged), first_candidate(delivered)
    name, label = before.get("name"), after.get("name")
    analysis = before.get("formulaAnalysis")
    if not all(isinstance(s,str) and s.strip()==s and s for s in (name,label,analysis)):
        return None
    if name in ("本例辨证组方","本例辨证组方加减") and label=="自拟方":
        kind = "self"
        if any(c.get("formulaNames") or c.get("baseFormulas") or c.get("constructionType") not in (None,"self_devised")
               for c in (before,after)):
            return None
    elif name == label + "加减":
        kind = "original"
        if any(c.get("identityDeclassified") or c.get("declassifiedFromFormulaNames") for c in (before,after)):
            return None
    else:
        return None
    def names(row):
        herbs=row.get("herbs")
        if not isinstance(herbs,list) or not all(isinstance(h,dict) and isinstance(h.get("name"),str) and h["name"].strip() for h in herbs):
            return []
        return sorted(h["name"] for h in herbs)
    fields = names(before)
    if not fields or len(set(fields)) != len(fields) or fields != names(after):
        return None
    content = dict(name=name,formulaAnalysis=analysis)
    return (dict(stage="formula_label",base=base,content=content,fields=fields),
            dict(digest=wire_hash([base,content,fields]),kind=kind,label=label))


def replay_formula_labels(queue, parse, closed):
    """每份请求须返回匹配的摘要和唯一允许的展示名。无凭据的差异一律保留。"""
    if not queue or not closed.formula_label_policy():
        return 0
    rows = parse([job for job,_ in queue])
    if not isinstance(rows,list) or len(rows) != len(queue):
        return 0
    return sum(row == expected for row,(_,expected) in zip(rows,queue))


def precaution_proofs(d, parse):
    """按病例批量复算两个已登记模板的条件，逐例绑定本次输入、诊断和处方药名。"""
    todo, keys = [], []
    for f in sorted(Path(d).glob("*.r1.json")):
        with open(f) as stream:
            out = json.load(stream)
        key, case = out.get("key"), out.get("input")
        prior = out.get("diagnose") or {}
        if (not isinstance(case, dict) or out.get("effectiveConversationRecorded") is not True
                or prior.get("status") != 200 or prior.get("ended") is not True or prior.get("errors") != []
                or prior.get("reuse") or not isinstance(prior.get("structured"), dict)):
            continue
        pres = (out.get("prescribe") or {}).get("structured") or {}
        lines = lookup(pres, ("nonPharma","precautions"))
        if not isinstance(lines, list) or not any(isinstance(line,str) and
                ("为孕妇" in line or line.startswith("本方汤药宜")) for line in lines):
            continue
        herbs = first_candidate(pres).get("herbs")
        if not isinstance(herbs, list) or not herbs or not all(isinstance(h,dict) for h in herbs):
            continue
        fields = [h.get("name") for h in herbs]
        # 只发实际用到的诊断字段。输出的提示和判定不发给重算器。
        body = {k:prior["structured"].get(k) for k in ("overview","therapy","westernDiagnosis")}
        todo.append(dict(stage="precaution_evidence", base=case, content=body, fields=fields))
        keys.append((key,wire_hash([case,body,fields])))
    result = {}
    if todo:
        rows = parse(todo)
        if isinstance(rows,list) and len(rows)==len(todo):
            for (key, digest),row in zip(keys,rows):
                if isinstance(row,dict) and row.get("digest")==digest:
                    result[key] = row
    return result


def differential_proofs(d, primary, parse, closed):
    """同例、同名、同栏，只认一处“无”所列各项的缺证提示。逐字重算，仍计入原稿差异率。"""
    queue, expected = [], []
    for path in sorted(Path(d).glob("*.r1.json")):
        with open(path) as stream:
            out = json.load(stream)
        key, case = out.get("key"), out.get("input")
        result = out.get("diagnose") or {}
        if not isinstance(case, dict) or result.get("status") != 200 or result.get("ended") is not True:
            continue
        delivered = result.get("structured")
        if not isinstance(delivered, dict) or "未诉" not in str(delivered):
            continue
        # selected_calls 会并回定向修订。隔离本次读取，正式审计仍从原始截获取证。
        missing = collections.Counter()
        calls, _ = selected_calls([dict(c) for c in primary.get(key, []) if c.get("stage") == "diagnose"], missing,
                                  pipeline=(out.get("measurement") or {}).get("pipeline"))
        if missing or not calls or any(c.get("finishReason") not in ("stop", "tool_calls") for c in calls):
            continue
        raw, origins = {}, {}
        for call in calls:
            raw.update(call["value"])
            bind_sources(origins, call, call["value"])
        candidates, bindings = [], []
        for group, rows in [("overview", "tcmDifferentials"), ("overview", "tcmDiseaseDifferentials"),
                            ("westernDiagnosis", "differentials")]:
            source, shown = (lookup(obj, (group, rows)) for obj in (raw, delivered))
            if not origins.get(group) or not isinstance(source, list) or not isinstance(shown, list):
                continue
            if len(source) != len(shown) or not all(isinstance(r, dict) for r in source + shown):
                continue
            label = {"tcmDifferentials": "syndrome", "tcmDiseaseDifferentials": "diseaseName", "differentials": "name"}[rows]
            names = [r.get(label) for r in source]
            if not all(isinstance(n, str) and n.strip() for n in names) or len(set(map(norm, names))) != len(names):
                continue
            if names != [r.get(label) for r in shown]:
                continue
            for i, (before, after) in enumerate(zip(source, shown)):
                if identity(before) != identity(after):
                    continue
                for field in ("reason", "distinguishingPoints"):
                    a, b = before.get(field), after.get(field)
                    if not isinstance(a, str) or not isinstance(b, str) or b.count("未诉") != 1:
                        continue
                    if "未诉" in a:
                        continue
                    match = re.search(r"(?:^|[。；;，,])无([一-鿿、]{1,48})(?=[。；;，,]|$)", a)
                    if not match:
                        continue
                    terms = re.split("[及、]", match[1])
                    if not all(1 <= len(term) <= 24 for term in terms) or len(set(terms)) != len(terms):
                        continue
                    rendered = a[:match.start(1)-1] + "未诉" + "、".join(terms) + a[match.end(1):]
                    if rendered != b:
                        continue
                    field_path = (group, rows, i, field)
                    candidates.append({"path": field_path, "terms": terms})
                    bindings.append((key, field_path, origins[field_path][0] if field_path in origins else origins[group], sha(a), sha(b)))
        if candidates and closed.differential_evidence():
            queue.append({"stage": "differential_evidence", "base": case, "content": raw, "fields": candidates})
            expected.append(bindings)
    verified = {}
    if queue:
        observed = parse(queue)
        if not isinstance(observed, list) or len(observed) != len(expected):
            return verified
        for proofs, targets in zip(observed, expected):
            if not isinstance(proofs, list) or len(proofs) != len(targets):
                continue
            for proof, (key, path, call, source_digest, digest) in zip(proofs, targets):
                if proof == digest:
                    verified[key, "/" + "/".join(map(str, path))] = (path, call, source_digest, digest)
    return verified

def audit(d, *, raw_trace=None, reference=False, n_examples=0, evidence=None, parse=parse_rows, closed=None,
          require_prescription_adoption=False):
    closed = closed or load_closed().Closed(ROOT)
    projections = closed.projections()
    trace = os.path.join(d, "trace")
    stats = collections.defaultdict(lambda: collections.Counter())
    field_same = collections.defaultdict(lambda: collections.Counter())
    examples = collections.defaultdict(list)
    cases = 0
    captured, measurements = {}, {}
    # 管线取自同例测量，不读调用、采纳记录中的自报值，不把候选版本传给外借的旧稿。
    pipelines = {}
    for f in Path(d).glob("*.r1.json"):
        with f.open() as stream:
            item = json.load(stream)
        key = item.get("key")
        if type(item.get("run")) is int and item["run"] == 1 and f.name == f"{key}.r1.json":
            measurements[key] = item.get("measurement") or {}
            pipelines[key] = measurements[key].get("pipeline")
    primary = index_trace(trace, parse, captured=captured, pipelines=pipelines, measurements=measurements)
    axis_receipts = {} if reference else axis_proofs(d, primary, parse, closed)
    collections_by_case = {} if reference else ordinary_collection_proofs(d, parse, closed)
    red_proofs = {} if reference else red_boundary_proofs(d, parse, closed)
    grounds_for_precautions = {} if reference else precaution_proofs(d, parse)
    groundings = {} if reference else differential_proofs(d, primary, parse, closed)
    affirmed = {} if reference else affirmed_triggers(d, primary, parse)
    recovered = [call for rows in primary.values() for call in rows if call.get("recovered")]
    fallback = index_trace(raw_trace, parse) if raw_trace else {}
    missing = collections.Counter()
    violations = collections.Counter()
    unterminated = 0
    ingress = []
    duplicate_herbs = []
    unresolved = []
    western_audit = []
    adoption = collections.Counter()
    label_queue = []
    for f in sorted(Path(d).glob("*.r1.json")):
        out = json.load(open(f)); key = out.get("key"); cases += 1
        if type(out.get("run")) is not int or out["run"] != 1 or os.path.basename(f) != f"{key}.r1.json":
            raise ValueError("mismatched case identity")
        measurements[key] = out.get("measurement") or {}
        calls = primary.get(key, [])
        def record(stage, pointer, sentence, verdict, origin=None, call=None):
            if evidence is not None:
                evidence.append({"key": key, "stage": stage, "path": pointer, "sha": sha(sentence.strip())[:16], "verdict": verdict,
                                 **({"call": call} if call else {}), **({"raw": "/".join(map(str, origin))} if origin else {})})
        if not reference:
            review_followup(out, calls, stats, missing, closed, record)
        for stage in ("diagnose", "prescribe"):
            result = out.get(stage) or {}
            delivered = result.get("structured") or None
            # 候选臂：没有正常结束的阶段，结构化结果不能当作交付。
            if not delivered or (not reference and (result.get("status") != 200 or result.get("ended") is not True or result.get("errors"))):
                missing[stage + ".delivery"] += 1
                if stage == "prescribe":
                    adoption["delivery"] += 1
                continue
            stage_calls = [c for c in calls if c.get("stage") == stage]
            if not stage_calls and raw_trace:
                stage_calls = [c for c in fallback.get(key, []) if c.get("stage") == stage]
                if stage_calls and not reference:
                    missing["foreignTrace." + stage] += 1
            raws, revisions = selected_calls([c for c in stage_calls if c["part"] not in SUPPLEMENT_PROMPTS and c["part"] not in ("medicine_plan","medicine_planner")], missing,
                                             pipeline=(out.get("measurement") or {}).get("pipeline"), unresolved=unresolved,
                                             western_audit=western_audit)
            if stage == "prescribe":
                reason = prescription_adoption_issue(key, measurements[key], captured, calls, raws)
                if reason:
                    adoption[reason] += 1
                    if require_prescription_adoption:
                        missing["prescribe.adoption."+reason] += 1
                        continue
            if not raws:
                missing[stage] += 1
                continue
            unterminated += sum(call.get("finishReason") is None for call in [*raws, *(r for r, _ in revisions)])
            # 关键字段与被采用的原值比，辨证取两半合并，开方最多取一份主稿。
            merged = {}
            origin = {}
            lifted = set()
            for call in raws:
                r = call["value"]
                # 一份新半稿覆盖相应整段，禁止将前稿被删字段拼回。
                if stage == "prescribe" and ("candidate" in r or "formula" in r):
                    merged.clear()
                    origin.clear()
                    r, lifted = proposal_envelope(r, closed, missing)
                merged.update(r)
                bind_sources(origin, call, r)
                if stage == "prescribe" and "_candidate_id" in call:
                    for name in {"candidate", *lifted}:
                        origin[name] = call["_candidate_id"]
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
            revision_drops = 0
            for call, fields in revisions:
                revision = call["value"]
                if "formulaAnalysis" in fields:
                    if isinstance(revision.get("formulaAnalysis"), str):
                        candidate = merged.get("candidate") or ((merged.get("formula") or {}).get("candidates") or [{}])[0]
                        candidate["formulaAnalysis"] = revision["formulaAnalysis"]
                        origin.pop(("candidate","formulaAnalysis"),None)
                        origin["formulaAnalysis"] = call.get("id")
                    else:
                        missing["unmatched.revision.formulaAnalysis"] += 1
                if "precautions" in fields:
                    lines = revision.get("precautions")
                    if isinstance(lines, list) and lines and all(isinstance(line, str) for line in lines):
                        merged["nonPharma"] = {**(merged.get("nonPharma") or {}), "precautions": lines}
                        for previous in list(origin):
                            if isinstance(previous,tuple) and previous[:2] == ("nonPharma","precautions"):
                                del origin[previous]
                        origin["nonPharma/precautions"] = call.get("id")
                    else:
                        missing["unmatched.revision.precautions"] += 1
                if "modifications" in fields:
                    # 删除编号属于编译后的工作副本，不能用它在原始药味清单上按下标删除；只核对台账记的条数。
                    drops = revision.get("dropModificationIndexes")
                    if isinstance(drops, list) and drops and all(type(i) is int and i >= 0 for i in drops):
                        revision_drops += len(set(drops))
                    else:
                        missing["unmatched.revision.modifications"] += 1
            accounted = set()
            additions = {}
            aligned = merged
            if stage == "prescribe":
                if not reference:
                    additions = authored_additions(affirmed.get(key, ()), delivered, merged, stage_calls, closed, missing)
                    for call in raws:
                        review_ingress(call, delivered, additions, missing, violations,
                                       closed=closed, measurement=measurements[key] if not reason else None)
                        ingress.extend({"key":key, **row} for row in call.get("_ingress", ()))
                    if review_deletions(delivered, merged, revision_drops, missing, violations, closed, additions):
                        accounted.add("modifications")
                    aligned = align_processing(delivered, merged, closed)
                    original_names = [norm(r["name"]) for r in first_candidate(merged).get("herbs") or []
                                      if isinstance(r,dict) and isinstance(r.get("name"),str)]
                    if not reason and len(original_names)!=len(set(original_names)):
                        # 采纳凭据已逐次核验。只读实际提供 candidate 的那一轮，不能拼入修复前的药味。
                        draft, = raws
                        ident = draft.get("_candidate_id", draft["id"])
                        providers = [c for c in stage_calls if not c.get("decision") and c.get("id")==ident]
                        if len(providers)==1:
                            projected,proof = prove_duplicate_herbs(delivered,merged,providers[0],measurements[key],
                                                                    parse,closed,origin)
                            if proof:
                                aligned = projected
                                duplicate_herbs.append({"key":key,**proof})
                    if review_herbs(delivered, aligned, violations, closed):
                        accounted.add("herbs")
            index = RawIndex(aligned, origin)
            shaped = merged
            if stage == "prescribe":
                shaped = {"formula": {"candidates": [first_candidate(merged)], "modifications": raw_modifications(merged) or None}}
            kd, kr = key_fields(delivered), key_fields(shaped)
            for name, value in kd.items():
                if (name in ("formulaName","herbs","modifications")) != (stage == "prescribe"):
                    continue
                before = kr.get(name)
                if name == "modifications":
                    before, value = before or 0, value or 0
                if value is None and before is None:
                    continue
                # 一侧有、一侧没有：结论被删掉或凭空添上，都是改动。
                same = value is not None and before is not None and norm(value) == norm(before)
                field_same[f"{stage}.{name}"]["same" if same else "changed"] += 1
                if not same and not reference and name not in ("herbs", "modifications"):
                    job = None
                    if name == "formulaName" and not reason and "herbs" in accounted:
                        job = formula_label_job(out, merged, delivered)
                    if job:
                        label_queue.append(job)
                    else:
                        violations[f"{stage}.{name}"] += 1
                if not same and name in accounted:
                    field_same[f"{stage}.{name}"]["accounted"] += 1
                if not same and len(examples[f"{stage}.{name}"]) < n_examples:
                    examples[f"{stage}.{name}"].append(f"{key}: {before} → {value}")
            notice = (closed.toxicity_notice(out, delivered, merged)
                      if stage == "prescribe" and "herbs" in accounted else None)
            added = (closed.added_precautions(out, delivered, merged, grounds_for_precautions.get(key))
                     if stage == "prescribe" and "herbs" in accounted and key in grounds_for_precautions else {})
            planner = western_problems(stage_calls, raws, delivered, closed) if stage == "prescribe" else {}
            plan_notices = medicine_notices(stage_calls, raws, delivered, merged, closed) if stage == "prescribe" else {}
            red_lines = red_boundary_sentences(out, delivered, merged, red_proofs.get(key)) if stage == "diagnose" else {}
            active_projections = projections
            western_facts = ("westernDiagnosis", "primary", "supportingFacts")
            if stage == "diagnose" and western_facts in projections:
                actual = lookup(delivered, western_facts)
                primary_path = western_facts[:-1]
                # 不能只按分句判断，否则整句删掉、重复或颠倒都能借用同栏的其他原句。
                if not (isinstance(actual, list) and len(actual) == 1 and isinstance(actual[0], str)
                        and actual[0].strip() == closed.western_projection(lookup(merged, primary_path))
                        == closed.western_projection(lookup(delivered, primary_path))):
                    active_projections = {k:v for k,v in projections.items() if k != western_facts}
            for pointer, section, s, verdict, origin_path in attribute(delivered, stage, index, active_projections):
                counter = stats[f"{stage}.{section}"]
                proof = groundings.get((key, pointer)) if stage == "diagnose" else None
                if proof and "未诉" in s:
                    path, call, source_digest, digest = proof
                    original = lookup(merged, path)
                    if (call == index.source(path) and isinstance(original, str) and
                            sha(lookup(delivered, path)) == digest and sha(original) == source_digest):
                        # 方案 §3 明确禁止“无”改“未诉”。来源可复算只用于查因，绝不豁免。
                        counter["negative_rewrite"] += 1
                        counter["not_in_raw"] += 1
                        violations["diagnose.negative_rewrite"] += 1
                        record(stage, pointer, s, "negative_rewrite", origin[path][1] if path in origin else path, call)
                        continue
                extra = re.fullmatch(r"/formula/modifications/(\d+)/(trigger|reason|targetPathogenesis)",pointer)
                if extra and int(extra[1]) in additions:
                    call, source_row = additions[int(extra[1])]
                    field = "symptomPathogenesis" if extra[2]=="targetPathogenesis" else extra[2]
                    result_kind = "template" if field=="trigger" else "in_raw"
                    counter[result_kind] += 1
                    record(stage, pointer, s, result_kind, ("rows", source_row, field), call)
                    continue
                axis_label = axis_receipts.get((key, pointer, s.strip())) if stage == "diagnose" else None
                if axis_label and verdict != "in_raw":
                    counter["template"] += 1
                    record(stage, pointer, s, "template", (axis_label, 0))
                    continue
                if verdict != "in_raw" and (pointer, s.strip()) in red_lines:
                    counter["template"] += 1
                    record(stage, pointer, s, "template", red_lines[pointer, s.strip()])
                    continue
                if (stage == "diagnose" and pointer == "/management/mustCollect/0" and s == ORDINARY_COLLECTION
                        and verdict != "in_raw" and verified_collection(out, delivered, merged, collections_by_case.get(key))):
                    counter["template"] += 1
                    record(stage, pointer, s, "template", ("m03.collection.policy",0))
                    continue
                if pointer in planner and verdict != "in_raw":
                    call, row = planner[pointer]
                    counter["in_raw"] += 1
                    counter["planner_raw"] += 1
                    record(stage, pointer, s, "in_raw", ("westernMedicines", row, "correspondingProblem"), call)
                    continue
                if pointer in plan_notices and verdict != "in_raw":
                    counter["template"] += 1
                    record(stage, pointer, s, "template", plan_notices[pointer])
                    continue
                if (pointer, s) in added and verdict != "in_raw":
                    counter["template"] += 1
                    record(stage, pointer, s, "template", added[pointer,s])
                    continue
                if pointer == notice:
                    counter["template"] += 1
                    record(stage, pointer, s, "template", ("m04.toxicity.notice",))
                    continue
                counter["in_raw" if verdict == "in_raw" else "not_in_raw"] += 1
                if verdict in ("moved", "partial"):
                    counter[verdict] += 1
                source = index.source(origin_path) if origin_path else None
                if origin_path in origin:
                    origin_path = origin[origin_path][1]
                if stage == "prescribe" and origin_path and source:
                    # 被采纳的修订只有被修改字段，原始回执中没有编译后的外层结构。
                    if origin_path[-1] == "formulaAnalysis" and source == origin.get("formulaAnalysis"):
                        origin_path = ("formulaAnalysis",)
                    elif origin_path[:2] == ("nonPharma", "precautions") and source == origin.get("nonPharma/precautions"):
                        origin_path = origin_path[1:]
                    elif origin_path[0] in lifted and source == origin.get("candidate"):
                        origin_path = ("candidate", *origin_path)
                record(stage, pointer, s, verdict, origin_path, source)
                if verdict != "in_raw" and n_examples and len(examples[f"{stage}.{section}"]) < n_examples:
                    examples[f"{stage}.{section}"].append(f"{key}: [{verdict}] {s[:80]}")
    if label_queue:
        # 字段原文差异与归因分开统计，G5 对照的原文相同率不变。
        count = replay_formula_labels(label_queue, parse, closed)
        if count:
            field_same["prescribe.formulaName"]["accounted"] += count
        if count < len(label_queue):
            violations["prescribe.formulaName"] += len(label_queue) - count
    if not reference and not trace_scope(measurements, captured):
        missing["traceScope"] += 1
    summary = {
        "cases": cases, "missing_main": dict(missing),
        "sentence_in_raw": {k: {**v, "rate": round(v["in_raw"] / max(1, v["in_raw"]+v["not_in_raw"]), 3)} for k, v in sorted(stats.items())},
        "field_same": {k: {**v, "rate": round(v["same"] / max(1, v["same"]+v["changed"]), 3)} for k, v in sorted(field_same.items())},
    }
    unknown = sum(adoption.values())
    summary["prescription_adoption"] = {"verified":cases-unknown, "unverified":unknown, "reasons":dict(adoption)}
    if duplicate_herbs:
        summary["m04_duplicate_herbs"] = duplicate_herbs
    if ingress:
        # 独立记录行位置及完整摘要，不混入 I9 的逐句分母。
        summary["m04_input_drops"] = ingress
    if unresolved:
        summary["m04_input_unresolved"] = unresolved
    if western_audit:
        summary["m03_western_inputs"] = western_audit
    summary["recovered_m04_calls"] = len(recovered)
    summary["recovered_missing_finish_reason"] = sum("finishReason" not in call for call in recovered)
    summary["adopted_missing_finish_reason"] = unterminated
    summary["unauthorized"] = dict(violations)
    summary["closed_templates_unverified"] = sorted(k for k, ok in closed.status.items() if not ok)
    # 阻断原因。对照臂只看证据是否齐全；候选臂另看未归因句与未记账的结论改动。
    blocking = {"missing." + k: v for k, v in missing.items()}
    if summary["recovered_missing_finish_reason"]:
        blocking["recovered.missingFinishReason"] = summary["recovered_missing_finish_reason"]
    if not reference:
        blocking.update({"unattributed." + k: v["not_in_raw"] for k, v in sorted(stats.items()) if v["not_in_raw"]})
        blocking.update({"changed." + k: v for k, v in sorted(violations.items())})
    summary["blocking"] = blocking
    return {"summary": summary, "examples": examples}

def main(argv):
    args = list(argv)
    value_of = lambda flag: args[args.index(flag) + 1] if flag in args else None
    dirs = [a for i, a in enumerate(args) if not a.startswith("--") and (i == 0 or args[i - 1] not in VALUE_FLAGS)]
    n_examples = int(value_of("--examples") or 0)
    reference = "--reference" in args
    evidence = [] if value_of("--evidence") else None
    report = {}
    for d in dirs:
        report[d] = audit(d, raw_trace=value_of("--raw-trace"), reference=reference, n_examples=n_examples, evidence=evidence,
                          require_prescription_adoption="--require-prescription-adoption" in args)
        if "--require-finish-reason" in args and report[d]["summary"]["adopted_missing_finish_reason"]:
            report[d]["summary"]["blocking"]["adopted.missingFinishReason"] = report[d]["summary"]["adopted_missing_finish_reason"]
        print(d)
        print(json.dumps(report[d]["summary"], ensure_ascii=False, indent=1))
        for k, v in report[d]["examples"].items():
            for e in v:
                print("   ", k, e)
    if evidence is not None:
        digest = hashlib.sha256()
        with open(value_of("--evidence"), "wb") as stream:
            for row in evidence:
                encoded = (json.dumps(row, ensure_ascii=False) + "\n").encode()
                digest.update(encoded)
                stream.write(encoded)
        if len(report) == 1:
            next(iter(report.values()))["summary"]["evidenceSha256"] = digest.hexdigest()
    if value_of("--json"):
        json.dump(report, open(value_of("--json"), "w"), ensure_ascii=False, indent=1)
    if "--strict" in args and (not report or any(not v["summary"]["cases"] or v["summary"]["blocking"] for v in report.values())):
        return 1
    return 0

if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
