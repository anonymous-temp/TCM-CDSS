"""流测试的真实结果复核。只返回条数和摘要，不输出病历、原文、路径或病例键。"""
import hashlib
import json
import runpy
import stat
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
receipts = runpy.run_path(str(HERE / "g6-receipts.py"))
auditor = runpy.run_path(str(HERE / "g5-faithfulness.py"))


def need(value):
    if not value:
        raise ValueError("unverified fixed receipts")


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def read(path):
    need(stat.S_ISREG(path.lstat().st_mode))
    return path.read_bytes()


def snapshot(root):
    # 固定目录本身也要检查，防止常规文件位于替换过的符号链接目录内。
    trace = root / "trace"
    for directory in (root, trace, trace / "decisions"):
        if directory == trace / "decisions" and not directory.exists() and not directory.is_symlink():
            continue
        need(stat.S_ISDIR(directory.lstat().st_mode))
    files = sorted(root.glob("*.r1.json"))
    rows = sorted(hashlib.sha256(read(path)).hexdigest() for path in files)
    calls = sorted(trace.glob("*.json")) + sorted((trace / "decisions").glob("*.json"))
    need(rows and calls)
    # 原始文件列表须与 JS 输入核验逐字节相同。逐次调用的文件名也参与前后比较。
    return (len(rows), hashlib.sha256("\n".join(rows).encode()).hexdigest(),
            [(str(p.relative_to(root)), hashlib.sha256(read(p)).hexdigest()) for p in calls])


def budget_for(root):
    # G7 必须按组、按冷测协议重算。原报告的 failed 为空不能代替脚本的退出码。
    command = [sys.executable, "-I", "-B", str(HERE / "g7-budget.py"), str(root),
               "--fixed-set", root.name, "--strict"]
    result = subprocess.run(command, capture_output=True, timeout=240, check=True)
    return json.loads(result.stdout)[str(root)]


def origins_for(root):
    rebuilt = []
    fresh = auditor["audit"](str(root), evidence=rebuilt, require_prescription_adoption=True)["summary"]
    # 对齐 --require-finish-reason 的候选口径。核验文件用生成器的 JSON 编码，顺序也不能变。
    need(fresh["adopted_missing_finish_reason"] == 0 and fresh["blocking"] == {}
         and fresh["closed_templates_unverified"] == [])
    blob = b"".join((json.dumps(row, ensure_ascii=False) + "\n").encode() for row in rebuilt)
    fresh["evidenceSha256"] = hashlib.sha256(blob).hexdigest()
    return fresh, rebuilt, blob


def verify(mode, root, folder, count, digest):
    need(mode in ("I9", "I25") and type(count) is int and count > 0)
    need(folder.name == root.name and stat.S_ISDIR(folder.lstat().st_mode))
    before = snapshot(root)
    need(before[:2] == (count, digest))
    records, calls = receipts["receipt_data"](root)
    need(len(records) == count)
    # 逐句内容完全相同也可能来自同病例的另一次生成。由原始清单核实会话、轮次、阶段和调用编号。
    need(auditor["trace_scope"]({key: row["measurement"] for key, row in records.items()}, calls))
    previous = json.loads(read(folder / "G6-receipts.json"))
    need(type(previous["cases"]) is int and previous["cases"] == count)
    if mode == "I25":
        budget = budget_for(root)
        need(budget["fixed_set"] == root.name and budget["failed"] == [])
        expected = json.loads(read(folder / "G7.json"))[str(root)]
        need(canonical(expected) == canonical(budget))
        proof = receipts["check_budget"](records, calls, budget)
        units = proof["calls"]
        need(units == len(calls) and units >= count)
    else:
        fresh, rebuilt, blob = origins_for(root)
        expected = json.loads(read(folder / "G5-B.json"))[str(root)]["summary"]
        need(canonical(expected) == canonical(fresh))
        existing = read(folder / "G5-B-sentences.jsonl")
        need(existing == blob and fresh["blocking"] == {} and fresh["cases"] == count)
        rows = [json.loads(line) for line in existing.splitlines()]
        proof = receipts["check_sentences"](records, calls, fresh, rows, replayed=rebuilt,
            precautions=[r for r in rebuilt if receipts["precaution_origin"](r)])
        proof["sha256"] = hashlib.sha256(existing).hexdigest()
        units = proof["sentences"]
        need(proof["stages"] == 3 * count and units >= proof["stages"])
    need(proof["errors"] == {} and canonical(previous[mode]) == canonical(proof))
    need(before == snapshot(root))
    return {"id": mode, "cases": count, "digest": digest, "units": units}


if __name__ == "__main__":
    try:
        ident, candidate, report, size, sha = sys.argv[1:]
        result = verify(ident, Path(candidate), Path(report), int(size), sha)
    except Exception:
        raise SystemExit("fixed receipts unavailable or inconsistent") from None
    print(canonical(result))
