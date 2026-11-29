#!/usr/bin/env python3
"""从本机教材切出证型病机和有明确因果句式的表现。所有输出引文在写盘前核对。"""

import argparse
from bisect import bisect_right
from collections import Counter, defaultdict
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import re
import unicodedata

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "src" / "data"
FOOD_BOOK = "中医食疗学"
DIAGNOSTICS_BOOK = "中医诊断学"
NUMERALS = "一二三四五六七八九十百"
SECTION = re.compile(rf"^第[{NUMERALS}]+节\s+(.+)$")
HEADING = re.compile(rf"^(?:第[{NUMERALS}]+[章节篇]\s|[{NUMERALS}]+、|[（(][{NUMERALS}0-9 ]+[）)]|\d+[.．]\s*\D)")
FIELD = re.compile(r"^(?:【([^】]+)】|([^：:，。；]{1,8})[：:])")
OWN_ANALYSIS = {"证候分析", "辨证分析", "病机", "分析"}
NUMBERED_FOOD = re.compile(rf"^（([{NUMERALS}]+)）(.+)$")
BARE_FOOD = re.compile(r"[\u3400-\u9fff \u3000]{2,12}")
SENTENCE = re.compile(r"[^。！？!?]+[。！？!?]?")
CLAUSE = re.compile(r"[^。！？!?；;]+")
QUOTED = re.compile(r'“[^”]*”|「[^」]*」|"[^"]*"|（[^）]*）|\([^)]*\)|《[^》]*》')
CAUSE = re.compile(
    r"(?<![缘原事变已])故(?:而)?(?:见|有|出现|发为)?|而见|"
    r"(?<![规法准原否])则(?:可)?(?:表现为|出现|致|见|有|为)?"
)
SEPARATOR = "，,：:、 \u3000"
# 「甚则」「重则」等修饰表现或描述变化程度。
DEGREE = ("甚", "更甚", "重", "轻", "剧", "严重", "每", "遇", "动", "劳")
FINDING_LEAD = re.compile(r"^(?:或(?:见|有)?|伴(?:见|有)?|甚(?:者|或)|可见|微有)")
FINDING_TAIL = re.compile(r"等(?:症|证候)?$")
CONTEXT_ONLY = re.compile(
    r"^(?:(?:临床(?:常|多)?见于|(?:本证)?多见于)[^，；。]+。$|"
    r"此处所述|证候分析详见|参见|详见)"
)


def quote_key(value):
    # 保留全部文字和标点，只折叠横向空格和 OCR 硬换行。
    return re.sub(r"[ \u3000\t\r\n]", "", value.strip())


def validate_substring(lines, line, value, field, *, starts_on_line=False):
    """引用必须完整落在该行 ±20 行的窗口内。"""
    if type(line) is not int or not 1 <= line <= len(lines):
        raise ValueError(f"{field} 原文行号无效：{line!r}")
    expected = quote_key(value)
    start = line - 1 if starts_on_line else max(0, line - 21)
    window = quote_key("\n".join(lines[start:line + 20]))
    offset = window.find(expected)
    if not expected or offset < 0 or (starts_on_line and offset >= len(quote_key(lines[start]))):
        raise ValueError(f"{field} 第 {line} 行无原文子串：{value!r}")


@dataclass(frozen=True)
class Passage:
    line: int
    parts: tuple[str, ...]

    def __post_init__(self):
        if not self.parts or not self.parts[0]:
            raise ValueError(f"第 {self.line} 行的分析栏为空")

    @property
    def text(self):
        return "".join(self.parts)

    def line_at(self, offset):
        ends = []
        length = 0
        for part in self.parts:
            length += len(part)
            ends.append(length)
        return self.line + bisect_right(ends, offset)


def field_at(lines, index):
    match = FIELD.match(lines[index])
    if not match:
        return "", lines[index]
    return match[1] or match[2], lines[index][match.end():].strip()


def read_passage(lines, index, end, kind):
    actual_kind, first = field_at(lines, index)
    if actual_kind != kind or not 0 < end - index <= 21:
        raise ValueError(f"第 {index + 1} 行的 {kind} 栏位或边界异常")
    # 栏名独占一行时，引用从文字实际出现的下一行开始。
    start = index if first else index + 1
    parts = ([first] if first else []) + lines[index + 1:end]
    return Passage(start + 1, tuple(parts))


def own_analysis(lines, row):
    anchor = row["elementAnalysis"]
    at = anchor["line"] - 1
    kind, _ = field_at(lines, at)
    if kind in OWN_ANALYSIS:
        end = at + (1 if field_at(lines, at)[1] else 2)
        value = quote_key(anchor["text"])
        while end < min(at + 21, len(lines)):
            if quote_key(read_passage(lines, at, end, kind).text) == value:
                break
            if HEADING.match(lines[end]) or field_at(lines, end)[0]:
                break
            end += 1
        passage = read_passage(lines, at, end, kind)
        if quote_key(passage.text) != value:
            raise ValueError(f"{row['id']} 第 {at + 1} 行的上游分析与原文不符")
        return kind, passage

    # 儿科学上游把后出现的「辨证要点」记作 elementAnalysis。
    # 在同一证型标题和这个锚点之间找唯一的「证候分析」。
    if row["book"] == "中医儿科学" and kind in {"辨证要点", "辨证"}:
        start = row["line"]
        matches = [i for i in range(start, at) if field_at(lines, i)[0] == "证候分析"]
        if len(matches) == 1 and not any(HEADING.match(lines[i]) for i in range(start, at)):
            analysis = matches[0]
            end = next((i for i in range(analysis + 1, at) if field_at(lines, i)[0]), at)
            return "证候分析", read_passage(lines, analysis, end, "证候分析")
    raise ValueError(f"{row['id']} 第 {at + 1} 行附近无法定位本证型的分析")


def causal_clauses(text):
    for clause in CLAUSE.finditer(text):
        value = clause.group()
        # 核对引文外的因果词。引文跨句或括号残缺时无法准确确定作用范围。
        search_text = QUOTED.sub(lambda quote: " " * len(quote[0]), value)
        if re.search(r'[“”「」"（）()《》]', search_text):
            continue
        markers = list(CAUSE.finditer(search_text))
        # 「不通则痛，故有头身疼痛」的外层结果由「故」引出。
        if len(markers) == 2 and markers[0][0] == "则" and markers[1][0].startswith("故"):
            if value[:markers[0].start()].endswith("不通") and value[markers[0].end():markers[1].start()].strip(SEPARATOR) == "痛":
                markers = markers[1:]
        if len(markers) != 1:
            continue
        marker = markers[0]
        cause = value[:marker.start()].strip(SEPARATOR)
        effect = value[marker.end():].strip(SEPARATOR)
        if len(cause) < 2 or len(effect) < 2 or not search_text[:marker.start()].strip(SEPARATOR):
            continue
        if marker[0].startswith("则") and (
            cause.endswith(DEGREE) or re.search(r"表现为|(?:^|[，、])(?:症见|可见|伴有)", cause)
        ):
            continue
        yield clause.start() + len(value) - len(value.lstrip(SEPARATOR)), cause, effect


def finding_key(value):
    return FINDING_TAIL.sub("", FINDING_LEAD.sub("", quote_key(value)))


def manifestation_keys(text):
    return {finding_key(part) for part in re.split(r"[。；;，,：:！？]", text)}


def explicit_findings(passage, manifestations):
    listed = manifestation_keys(manifestations)
    seen = set()
    results = []
    for offset, cause, effect in causal_clauses(passage.text):
        line = passage.line_at(offset)
        # 逗号后的片段可能另叙一事。只保留证候栏可核对的原文表现项。
        for part in re.split(r"[，,]", effect):
            finding = FINDING_TAIL.sub("", part.strip())
            if len(finding) < 2 or finding_key(finding) not in listed:
                continue
            key = (finding, cause)
            if key not in seen:
                seen.add(key)
                results.append({"finding": finding, "mechanism": cause, "line": line})
    return results


def analysis_summary(passage):
    fallback = None
    for sentence in SENTENCE.finditer(passage.text):
        text = sentence.group().strip()
        if not text or CONTEXT_ONLY.match(text):
            continue
        # 生理叙述或很短的因果前项之后，优先采用同一句更完整的病理链。
        causes = list(causal_clauses(text))
        if causes and causes[0][0] == 0:
            if len(causes[0][1]) >= 6:
                offset, mechanism, _ = causes[0]
            else:
                offset, mechanism, _ = next((cause for cause in causes[1:] if len(cause[1]) >= 6), causes[0])
        else:
            offset, mechanism = 0, text
        result = passage.line_at(sentence.start() + offset), mechanism
        if len(mechanism) >= 6:
            return result
        fallback = fallback or result
    if fallback:
        return fallback
    raise ValueError(f"第 {passage.line} 行无可提取的病机概括")


def diagnostics_passages(lines, entries):
    by_name = {}
    missing = {}
    for entry in entries:
        name = entry["name"]
        if entry["line"] is None:
            missing[name] = "上游合成证，无教材行号"
            continue
        index = entry["line"] - 1
        if not HEADING.match(lines[index]) or not lines[index].endswith(name):
            raise ValueError(f"{name} 的教材标题与索引行号不符")
        end = next((i for i in range(index + 1, index + 21) if HEADING.match(lines[i])), index + 21)
        fields = {field_at(lines, i)[0]: i for i in reversed(range(index + 1, end))}
        analysis = fields.get("证候分析")
        if name == "气分证" and analysis is None:
            # 原文排版把气分证的分析插进血分实热证的表现段。两端都由气分证专名锚定。
            start, stop = [
                next((i for i in range(index + 1, index + 21) if lines[i].startswith(prefix)), None)
                for prefix in ("【证候分析】多因卫分之邪不解，传入气分", "【辨证要点】发热、汗出、口渴、舌红苔黄、脉数有力等为温热类温病气分证")
            ]
            if start is not None and stop is not None and start < stop:
                by_name[name] = (read_passage(lines, start, stop, "证候分析"), entry["manifestationsText"])
                continue
        if analysis is None or fields.get("证候表现", end) >= analysis:
            missing[name] = "本证标题下无独立证候分析"
            continue
        stop = next((i for i in range(analysis + 1, end) if field_at(lines, i)[0]), end)
        by_name[name] = (read_passage(lines, analysis, stop, "证候分析"), entry["manifestationsText"])
    return by_name, missing


def syndrome_key(value):
    # 与 diagnosticsCriteriaFor 共用原名、证字后缀及受治理别名表。
    clean = unicodedata.normalize("NFKC", value)
    return re.sub(r"""[\s，,。．.；;：:、（）()“”"'‘’！!？?]""", "", clean).removesuffix("证")


def food_passages(lines):
    title = lines.index(FOOD_BOOK)
    # 同一篇名在目录和正文各有一处。
    contents = lines.index("下篇\u3000各\u3000论", title)
    start = lines.index("下篇\u3000各\u3000论", contents + 1)
    end = lines.index("全国中医药行业高等教育“十三五”规划教材", start)
    disease = group = ""
    by_disease = defaultdict(list)
    for i in range(start, end):
        section = SECTION.match(lines[i])
        if section:
            disease, group = quote_key(section[1]), ""
        if not lines[i].startswith("【证机概要】"):
            continue
        numbered = NUMBERED_FOOD.fullmatch(lines[i - 2])
        bare = BARE_FOOD.fullmatch(lines[i - 2])
        if not disease or not (numbered or bare) or field_at(lines, i - 1)[0] != "证候":
            raise ValueError(f"食疗学第 {i + 1} 行附近的病—证标题格式异常")
        syndrome = numbered[2] if numbered else bare[0]
        if not numbered or numbered[1] == "一":
            group = quote_key(lines[i - 3]) if BARE_FOOD.fullmatch(lines[i - 3]) else ""
        passage = read_passage(lines, i, i + 1, "证机概要")
        by_disease[disease].append((syndrome_key(syndrome), group, passage, field_at(lines, i - 1)[1]))
    if not by_disease:
        raise ValueError("未在《中医食疗学》正文找到证机概要")
    return by_disease


def matching_food(row, foods, aliases):
    names = {quote_key(name) for name in [row["disease"], *row["diseaseAliases"]] if name}
    syndromes = {syndrome_key(row["syndrome"]), syndrome_key(row["syndromeName"])} - {""}
    diseases = {name: foods[name] for name in sorted(names) if name in foods}
    if not diseases:
        return None, "病名未匹配"
    targets = {aliases.get(name, name) for name in syndromes}
    group = quote_key(row["group"])
    matches = [
        (disease, name, passage, manifestations) for disease, entries in diseases.items()
        for name, food_group, passage, manifestations in entries
        if aliases.get(name, name) in targets and (not group or not food_group or group == food_group)
    ]
    if not matches:
        return None, "同病证型未匹配"
    if len(matches) > 1:
        return None, "食疗候选不唯一"
    return matches[0], None


def validate_entry(lines, entry, passage, finding_passages, label):
    line = entry["source"]["line"] if "source" in entry else entry["line"]
    if not passage.line <= line < passage.line + len(passage.parts):
        raise ValueError(f"{label} 行号在分析栏之外")
    validate_substring(lines, line, entry["mechanism"], f"{label}.mechanism", starts_on_line=True)
    if quote_key(entry["mechanism"]) not in quote_key(passage.text):
        raise ValueError(f"{label} 的病机在分析栏之外")
    for finding in entry["findings"]:
        line = finding["line"]
        if not any(
            cited.line <= line < cited.line + len(cited.parts)
            and quote_key(finding["finding"]) in quote_key(cited.text)
            and quote_key(finding["mechanism"]) in quote_key(cited.text)
            for cited in finding_passages
        ):
            raise ValueError(f"{label} 第 {line} 行的表现或病机在分析栏之外")
        validate_substring(lines, line, finding["mechanism"], f"{label}.findings.mechanism", starts_on_line=True)
        validate_substring(lines, line, finding["finding"], f"{label}.findings.finding")


def build(lines, rows, criteria):
    foods = food_passages(lines)
    diagnostics, missing = diagnostics_passages(lines, criteria["entries"])
    aliases = {syndrome_key(name): syndrome_key(target) for name, target in criteria["aliases"].items()}
    by_syndrome = {}
    for name, (passage, manifestations) in diagnostics.items():
        line, mechanism = analysis_summary(passage)
        entry = {"mechanism": mechanism, "findings": explicit_findings(passage, manifestations), "line": line}
        validate_entry(lines, entry, passage, [passage], name)
        by_syndrome[name] = entry
    diagnostics_names = {syndrome_key(name): name for name in by_syndrome}

    by_row = {}
    unmatched = {}
    for row in rows:
        row_id = row["id"]
        if row_id in by_row or row_id in unmatched:
            raise ValueError(f"教材行 ID 重复：{row_id}")
        supporting = []
        if row.get("elementAnalysis"):
            kind, passage = own_analysis(lines, row)
            book = row["book"]
            line, mechanism = analysis_summary(passage)
            findings = explicit_findings(passage, row["manifestations"])
        else:
            match, reason = matching_food(row, foods, aliases)
            if match is None:
                unmatched[row_id] = reason
                continue
            disease, food_syndrome, passage, manifestations = match
            book, kind = FOOD_BOOK, "证机概要"
            line, mechanism = passage.line, passage.text
            findings = explicit_findings(passage, manifestations)
            # 三处证名原名相同，且食疗证候、教材行均列有该表现，才补通用证候分析。
            diagnostic_name = diagnostics_names.get(food_syndrome)
            if diagnostic_name and food_syndrome in {syndrome_key(row["syndrome"]), syndrome_key(row["syndromeName"])}:
                observed = manifestation_keys(manifestations) & manifestation_keys(row["manifestations"])
                extra = [pair for pair in by_syndrome[diagnostic_name]["findings"] if finding_key(pair["finding"]) in observed]
                if extra:
                    supporting.append(diagnostics[diagnostic_name][0])
                    findings.extend(extra)
            # 任务书明确给出的感冒风寒束表例子，只补表证中这一条共性引文。
            if disease == "感冒" and syndrome_key(row["syndrome"]) == "风寒束表":
                supporting.append(diagnostics["表证"][0])
                findings.extend(pair for pair in by_syndrome["表证"]["findings"] if pair["finding"] == "恶寒发热")
        entry = {"mechanism": mechanism, "source": {"book": book, "line": line, "kind": kind},
                 "findings": findings}
        validate_entry(lines, entry, passage, [passage, *supporting], row_id)
        by_row[row_id] = entry

    table = {"schemaVersion": 1, "byRow": by_row, "bySyndrome": by_syndrome}
    audit = {"foodSummaries": sum(map(len, foods.values())), "unmatchedRows": unmatched,
             "missingDiagnostics": missing}
    return table, audit


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path)
    parser.add_argument("--output", type=Path, default=DATA / "tcm-syndrome-mechanisms.json")
    parser.add_argument("--audit", type=Path)
    args = parser.parse_args()
    textbook = json.loads((DATA / "tcm-textbook-syndrome-formula-table.json").read_text(encoding="utf-8"))
    criteria = json.loads((DATA / "tcm-diagnostics-syndrome-criteria.json").read_text(encoding="utf-8"))
    source = (args.source or ROOT / textbook["source"]["file"]).read_bytes()
    digest = hashlib.sha256(source).hexdigest()
    if any(index["source"]["sha256"] != digest for index in (textbook, criteria)):
        raise ValueError("教材全文的摘要与输入索引不一致，无法验证行号")
    lines = [line.strip() for line in source.decode("utf-8").split("\n")]
    table, audit = build(lines, textbook["rows"], criteria)
    write_json(args.output, table)
    if args.audit:
        write_json(args.audit, audit)
    by_row = table["byRow"]
    print(f"byRow {len(by_row)}/{len(textbook['rows'])}，有 findings {sum(bool(r['findings']) for r in by_row.values())}")
    print(f"bySyndrome {len(table['bySyndrome'])}/{len(criteria['entries'])}，食疗证机概要 {audit['foodSummaries']}")
    print("未匹配教材行：", dict(Counter(audit["unmatchedRows"].values())))


if __name__ == "__main__":
    main()
