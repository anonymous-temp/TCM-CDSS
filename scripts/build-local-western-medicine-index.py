#!/usr/bin/env python3
"""Build the compact outpatient Western-medicine label index (src/data/local-western-medicine-index.json).

2026-12-23 第一一五轮（业主：西药说明书先查本机库，查不到再去 EviMed）。与中成药索引同一份说明书工作簿、同一组字段。
筛选边界、剂型与盐类规则在 src/data/western-label-name-rules.source.json，运行时读同一份。

同一药名（含剂型）在工作簿里常有几十到几百个厂家的说明书，只留一条：
  1. 先取「适应证写法相同」的行数最多的那一组，再取组内「用法用量写法相同」的行数最多的那一组——个别厂家抓错、串行的说明书因此选不上；
  2. 组内取有内容的字段最多、总字数最多的一条；再相同取工作簿里靠前的一条。
超长字段在句末截断，不在半句话里截：用法用量截成「一次1」会变成另一个剂量。

用法：python3 scripts/build-local-western-medicine-index.py [--source <xlsx>] [--output <json>]
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import re
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

from openpyxl import load_workbook

PROJECT_ROOT = Path(__file__).resolve().parents[1]
RULES_PATH = PROJECT_ROOT / "src/data/western-label-name-rules.source.json"
DEFAULT_OUTPUT = PROJECT_ROOT / "src/data/local-western-medicine-index.json"

# 来源路径、清洗、指纹与中成药索引共用一份实现（脚本名带连字符，不能直接 import）。
_spec = importlib.util.spec_from_file_location("patent_index", Path(__file__).with_name("build-local-patent-medicine-index.py"))
patent_index = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(patent_index)
clean, file_sha256, fingerprint = patent_index.clean, patent_index.file_sha256, patent_index.fingerprint

FIELD_LIMITS = {"indication": 500, "usage": 700, "adverseReaction": 100, "contraindication": 500,
                "precaution": 300, "children": 200, "elderly": 150, "pregnancyLactation": 200, "interaction": 250}
COLUMNS = {"indication": "功能主治/适应症", "usage": "用法用量", "adverseReaction": "不良反应", "contraindication": "禁忌",
           "precaution": "注意事项", "children": "儿童用药", "elderly": "老年患者用药",
           "pregnancyLactation": "孕妇及哺乳期妇女用药", "interaction": "药物相互作用"}
SELECTION_BOUNDARY = (
    "主分类=西药；批准文号为化学药品或生物制品（国药准字H/S/J、注册证号H/S）；药名以受治理的口服或外用剂型结尾，"
    "不收注射剂、输液、透析液、疫苗、诊断用药与空心胶囊；适应证、用法用量、生产厂家齐全；"
    "同一药名（含剂型）取适应证与用法写法最常见的一组里字段最完整的一条"
)


def cut_at_sentence(text: str, limit: int) -> str:
    """不超过 limit 字，在句末截断；第一句就超长时该字段留空（宁缺，不给半句）。"""
    if len(text) <= limit:
        return text
    ends = [match.end() for match in re.finditer(r"[。；;]", text[:limit])]
    return text[: ends[-1]].strip() if ends else ""


def product_name(value: object) -> str:
    """去掉括号里的商品名、规格；「(Ⅱ)」这类型号是另一个规格或组成，留在药名里。"""
    text = unicodedata.normalize("NFKC", clean(value, 160))
    kept = re.sub(r"\(([^()]*)\)", lambda m: f"({m.group(1)})" if re.fullmatch(r"[IVX]{1,4}", m.group(1)) else "", text)
    return re.sub(r"\s+", "", kept)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, default=patent_index.DEFAULT_SOURCE)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    source = args.source.resolve()
    if not source.is_file():
        raise SystemExit(f"Local medicine workbook not found: {source}")
    rules = json.loads(RULES_PATH.read_text(encoding="utf-8"))
    forms = sorted(rules["forms"]["systemic"] + rules["forms"]["local"], key=len, reverse=True)
    former_name = re.compile(rules["explicitFormerNamePattern"])

    rows = load_workbook(source, read_only=True, data_only=True).active.iter_rows(values_only=True)
    headers = [str(value or "").strip() for value in next(rows)]
    required = ["产品名称", "包装规格", "批准文号", "生产厂家", "主分类", "子分类", "详情链接", *COLUMNS.values()]
    missing = [name for name in required if name not in headers]
    if missing:
        raise SystemExit(f"Local medicine workbook missing columns: {', '.join(missing)}")
    at = {name: headers.index(name) for name in required}

    skipped: Counter[str] = Counter()
    groups: dict[str, list[dict[str, str]]] = defaultdict(list)
    aliases: dict[str, set[str]] = defaultdict(set)
    source_row_count = 0
    for row in rows:
        source_row_count += 1
        if clean(row[at["主分类"]], 20) != "西药":
            continue
        raw_name = unicodedata.normalize("NFKC", clean(row[at["产品名称"]], 160))
        name = product_name(raw_name)
        category = clean(row[at["子分类"]], 80)
        approval = clean(row[at["批准文号"]], 100)
        manufacturer = clean(row[at["生产厂家"]], 160)
        bare = re.sub(r"\([IVX]+\)$", "", name)
        if any(word in name for word in rules["excludedNameWords"]) or category in rules["excludedCategories"]:
            skipped["排除的药名或类别"] += 1
            continue
        form = next((item for item in forms if bare.endswith(item)), None)
        if not form or len(bare) - len(form) < 2 or not re.fullmatch(r"[一-鿿A-Za-z0-9α-ωΑ-Ω+\-.,·]+", bare):
            skipped["不是口服或外用剂型"] += 1
            continue
        if not re.sub(r"\s", "", approval).upper().startswith(tuple(rules["approvalPrefixes"])):
            skipped["批准文号不是化学药品或生物制品"] += 1
            continue
        record = {
            "name": name,
            "specification": clean(row[at["包装规格"]], 160),
            "approvalNumber": approval,
            "manufacturer": manufacturer,
            "category": category,
            "url": clean(row[at["详情链接"]], 500),
        }
        for field, column in COLUMNS.items():
            # 「｜」是说明书条目一行里的栏目分隔符。
            record[field] = cut_at_sentence(clean(row[at[column]], 20_000).replace("｜", "/").replace("|", "/"), FIELD_LIMITS[field])
        if not record["indication"] or not record["usage"] or not manufacturer:
            skipped["缺适应证、用法用量或厂家"] += 1
            continue
        groups[name].append(record)
        for match in former_name.finditer(raw_name):
            alias = product_name(match.group(1))
            if alias != name:
                aliases[alias].add(name)

    def wording(text: str) -> str:
        return re.sub(r"[\W_]+", "", text)

    entries = []
    for name in sorted(groups):
        records = groups[name]
        # Counter.most_common 对并列按首次出现排序，结果可重现。
        for field in ("indication", "usage"):
            common = Counter(wording(record[field]) for record in records).most_common(1)[0][0]
            records = [record for record in records if wording(record[field]) == common]
        best = max(records, key=lambda record: (sum(bool(value) for value in record.values()), sum(map(len, record.values()))))
        entries.append({**best, "fingerprint": fingerprint(best), "sourceRows": len(groups[name])})

    payload = {
        "schemaVersion": "local-western-medicine-label-index-v1",
        "sourceFile": source.name,
        "sourceSha256": file_sha256(source),
        "sourceRowCount": source_row_count,
        "selectionBoundary": SELECTION_BOUNDARY,
        "entryCount": len(entries),
        # 只收产品名称里明确写着「原名/曾用名」、且只对应一个药名的。
        "aliases": {alias: next(iter(names)) for alias, names in sorted(aliases.items()) if len(names) == 1 and alias not in groups},
        "entries": entries,
    }
    args.output.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Built {args.output}: {len(entries)} Western medicine labels ({args.output.stat().st_size} bytes), {len(payload['aliases'])} aliases, "
          f"from {sum(map(len, groups.values()))} of {source_row_count} rows; skipped {dict(skipped)}")


if __name__ == "__main__":
    main()
