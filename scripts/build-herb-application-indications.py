#!/usr/bin/env python3
"""校验人工整理的《中药学》【应用】条目并生成运行时表。"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REFERENCE = "src/data/tcm-herb-textbook-references.json"
CURATED = ROOT / "src/data/tcm-herb-application-indications.source.json"
OUTPUT = ROOT / "src/data/tcm-herb-application-indications.json"
NUMBERED = re.compile(r"^(\d+)\.")
HEADING_END = re.compile(r"[ \u3000\t]+")
# 两处教材 OCR 在标题内部插入了空格，保留带空格的原文标题。
OCR_HEADINGS = {"五倍子": {"遗精，滑 精"}, "檀香": {"寒凝气滞，胸膈不舒，胸痹心痛，脘腹疼痛，呕吐食 少"}}


@dataclass(frozen=True)
class Application:
    entry: int
    line: int
    heading: str
    text: str


def applications(name: str, herb: dict) -> list[Application]:
    lines = herb.get("applications", "").split("\n")
    if not lines[0]:
        return []
    # 索引的 applicationsLine 指向【应用】标记。编号段从下一行起，
    # 同行单段的首条与标记同行。空行保留，后续条目用原始偏移。
    first_line = herb["applicationsLine"] + bool(NUMBERED.match(lines[0]))
    starts = [0, *(index for index, line in enumerate(lines[1:], 1) if NUMBERED.match(line))]
    entries = []
    for start, end in zip(starts, [*starts[1:], len(lines)]):
        raw = lines[start]
        number = NUMBERED.match(raw)
        content = raw[number.end():].strip() if number else raw.strip()
        heading = next(
            (value for value in OCR_HEADINGS.get(name, ()) if content.startswith(value)),
            HEADING_END.split(content, maxsplit=1)[0],
        )
        # 无标题的单段，以及索引错归药味的段，仍计入漏收分母。
        if re.search(r"[。！？]", heading):
            heading = ""
        entry = int(number[1]) if number else 1
        entries.append(Application(entry, first_line + start, heading, "\n".join(lines[start:end])))
    return entries


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def check_text(value: object, original: str, label: str) -> None:
    require(isinstance(value, str) and bool(value.strip()) and value in original, f"{label} 不是原文子串")


def validate(curated: dict, reference: dict, corpus_lines: list[str] | None) -> tuple[dict, int]:
    require(type(curated.get("schemaVersion")) is int and curated["schemaVersion"] == 1, "schemaVersion 应为 1")
    require(curated.get("source") == REFERENCE, "source 应指向教材索引")
    source_herbs = reference["herbs"]
    source_entries = {
        (name, row.entry, row.line): row
        for name, herb in source_herbs.items()
        for row in applications(name, herb)
    }
    by_number = defaultdict(list)
    for (name, entry, _), original in source_entries.items():
        by_number[name, entry].append(original)
    accounted_for = set()
    herbs = {}
    for name, rows in sorted(curated["herbs"].items()):
        require(isinstance(rows, list) and bool(rows), f"{name} 条目必须为非空数组")
        for row in rows:
            entry, line = row["entry"], row["line"]
            label = f"{name} 第 {entry} 条（{line} 行）"
            candidates = by_number.get((name, entry), [])
            require(
                type(entry) is int and type(line) is int and len(candidates) == 1
                and line == source_herbs[name]["applicationsLine"],
                f"{label} 与教材索引编号或行号不符",
            )
            original = candidates[0]
            key = (name, entry, original.line)
            require(key not in accounted_for, f"{label} 重复")
            check_text(row["heading"], original.text, f"{label} heading")
            require(row["heading"] == original.heading, f"{label} heading 与条目标题不符")
            require(isinstance(row["uses"], list) and bool(row["uses"]), f"{label} uses 必须为非空数组")
            if corpus_lines is not None:
                original_lines = original.text.split("\n")
                actual = corpus_lines[original.line - 1:original.line - 1 + len(original_lines)]
                if actual and actual[0].startswith("【应用】"):
                    actual[0] = actual[0].removeprefix("【应用】")
                require("\n".join(actual).strip() == original.text.strip(), f"{label} 与教材全文行号或原文不符")
            uses = []
            for index, use in enumerate(row["uses"], 1):
                use_label = f"{label} uses[{index}]"
                quote = use["quote"]
                check_text(quote, original.text, f"{use_label}.quote")
                pattern = use["pattern"]
                if pattern is not None:
                    check_text(pattern, quote, f"{use_label}.pattern")
                symptoms = use["symptoms"]
                require(isinstance(symptoms, list) and bool(symptoms), f"{use_label}.symptoms 必须为非空数组")
                for symptom in symptoms:
                    check_text(symptom, quote, f"{use_label}.symptom {symptom!r}")
                require(len(symptoms) == len(set(symptoms)), f"{use_label}.symptoms 重复")
                normalized_use = {"pattern": pattern, "symptoms": symptoms, "quote": quote}
                require(normalized_use not in uses, f"{use_label} 重复")
                uses.append(normalized_use)
            herbs.setdefault(name, []).append({"entry": entry, "heading": row["heading"], "line": line, "uses": uses})
            accounted_for.add(key)
        herbs[name].sort(key=lambda row: row["entry"])

    for omission in curated["omissions"]:
        key = (omission["herb"], omission["entry"], omission["line"])
        require(key in source_entries and key not in accounted_for, f"漏收条目与索引不符或重复：{key}")
        require(isinstance(omission["reason"], str) and bool(omission["reason"].strip()), f"漏收条目缺少理由：{key}")
        accounted_for.add(key)
    missing = source_entries.keys() - accounted_for
    require(not missing, f"存在未整理且未登记漏收的条目：{sorted(missing)[:5]}")
    return {"schemaVersion": 1, "source": REFERENCE, "herbs": herbs}, len(source_entries)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--curated", type=Path, default=CURATED)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--corpus", type=Path, help="可指定教材全文。默认在本机教材存在时核对原文及行号。")
    args = parser.parse_args()
    reference = json.loads((ROOT / REFERENCE).read_text(encoding="utf-8"))
    curated = json.loads(args.curated.read_text(encoding="utf-8"))
    local_corpus = ROOT / reference["source"]["file"]
    corpus = args.corpus or (local_corpus if local_corpus.is_file() else None)
    corpus_lines = corpus.read_text(encoding="utf-8").splitlines() if corpus else None
    output, total = validate(curated, reference, corpus_lines)
    args.output.write_text(json.dumps(output, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    entries = [row for rows in output["herbs"].values() for row in rows]
    print(f"{len(output['herbs'])} 味，{len(entries)}/{total} 条，{sum(len(row['uses']) for row in entries)} 组用例，"
          f"{total - len(entries)} 条漏收。{'已回查教材全文。' if corpus else '已核对教材索引。'}")


if __name__ == "__main__":
    try:
        main()
    except (KeyError, OSError, TypeError, ValueError) as error:
        print(f"校验失败：{error}", file=sys.stderr)
        sys.exit(1)
