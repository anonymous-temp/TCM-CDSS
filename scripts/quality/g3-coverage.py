#!/usr/bin/env python3
"""区分已登记、被扫描器引用、尚需验证三种状态。静态引用不能当成用例通过。"""
import argparse
import ast
from collections import Counter
from pathlib import Path
import json
import os

os.umask(0o077)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("ledger", type=Path)
parser.add_argument("--expect", type=int, default=185)
parser.add_argument("--json", type=Path)
parser.add_argument("--strict", action="store_true")
args = parser.parse_args()
rows = json.loads((args.ledger / "ledger.json").read_text())
by_id = {row["id"]: row for row in rows}
if not rows or len(rows) != args.expect or len(by_id) != len(rows) or not all(isinstance(i, str) and i for i in by_id):
    parser.error("incomplete or duplicate ledger IDs")
source = ast.parse((args.ledger / "ledger-scan.py").read_text())
referenced = set()
dynamic = []
for n in ast.walk(source):
    if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == "hit":
        if n.args and isinstance(n.args[0], ast.Constant) and isinstance(n.args[0].value, str):
            referenced.add(n.args[0].value)
        else:
            dynamic.append(n.lineno)
remaining = sorted(set(by_id) - referenced)
# 旧脚本单独统计主动收回剂量的页面，仍逐病例进入配对差异检查。
info = set(json.loads(Path(__file__).with_name("reference-digests.json").read_text())["scannerInfoCodes"])
if info.intersection(by_id):
    parser.error("an informational counter conflicts with a ledger entry")
report = {
    "registered": len(rows), "scannerReferences": len(set(by_id) & referenced),
    "notReferenced": remaining, "unregisteredChecks": sorted(referenced - set(by_id) - info),
    "informationalChecks": sorted(referenced & info),
    "dynamicCallLines": dynamic,
    "remainingByKind": dict(Counter(by_id[k].get("checkKind", "unknown") for k in remaining)),
    "scope": "static scanner references only; a zero hit count is not proof of coverage",
}
result = json.dumps(report, ensure_ascii=False, indent=2)
if args.json:
    args.json.write_text(result)
print(result)
if args.strict and (remaining or dynamic or report["unregisteredChecks"]):
    raise SystemExit(1)
