#!/usr/bin/env python3
"""Verify the six-school table against the explicitly allowed local editions."""

import argparse
import copy
import json
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
TABLE = ROOT / "src/data/lineage-lens-criteria.source.json"
UTF8_ROOTS = (
    Path("/var/tmp/r1094/corpus-utf8").resolve(),
    Path("/var/tmp/r1094/corpus-web/txt").resolve(),
)
GB_ROOT = (
    ROOT / "中医补充数据/TCM-Ancient-Books-master"
).resolve()
SCHOOLS = {
    "support-yang",
    "warm-disease",
    "nourish-yin-danxi",
    "warm-tonify",
    "spleen-stomach",
    "classical-formula",
}
EVIDENCE_FIELDS = ("file", "book", "section", "line", "quote", "speaker", "stance")
BOUNDARY_FIELDS = ("necessaryPremises", "opposingGroups", "exceptions")
DESCRIPTION_KINDS = {"disease", "pattern"}


class InvalidTable(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise InvalidTable(message)


def without_layout(text):
    # Keep wording and variant characters as printed in the cited local file.
    return "".join(
        char for char in text
        if not char.isspace() and not unicodedata.category(char).startswith("P")
    )


def nonblank(value):
    return isinstance(value, str) and bool(value.strip())


def load_sources(entries):
    sources = {}
    for book, edition in entries.items():
        path = (ROOT / edition["file"]).resolve()
        encoding = edition["encoding"]
        allowed = (
            encoding == "utf-8" and path.parent in UTF8_ROOTS and path.name == f"{book}.txt"
            or encoding == "gb18030"
            and path.parent == GB_ROOT
            and re.fullmatch(r"\d+-" + re.escape(book) + r"\.txt", path.name)
        )
        require(allowed and nonblank(edition["edition"]), f"{book}: invalid edition")
        sources[book] = (edition["file"], path.read_text(encoding=encoding).splitlines())
    return sources


def check_evidence(ev, where, sources, *, findings_required=False):
    for field in EVIDENCE_FIELDS:
        if field != "line":
            require(nonblank(ev.get(field)), f"{where}: missing {field}")
    book = ev["book"]
    require(book in sources, f"{where}: unregistered book {book}")
    file, lines = sources[book]
    require(ev["file"] == file, f"{where}: different source file for {book}")
    line = ev["line"]
    require(type(line) is int and 1 <= line <= len(lines), f"{where}: invalid line {line}")
    quote = without_layout(ev["quote"])
    nearby = without_layout("\n".join(lines[max(0, line - 4):line + 3]))
    require(bool(quote) and quote in nearby, f"{where}: quote absent near {book}:{line} (±3)")
    if findings_required:
        require("findings" in ev, f"{where}: missing findings")
    findings = ev.get("findings", [])
    require(isinstance(findings, list), f"{where}: findings must be a list")
    for finding in findings:
        require(nonblank(finding) and finding in ev["quote"], f"{where}: finding absent: {finding!r}")
    normalized = [without_layout(finding) for finding in findings]
    require(all(normalized) and len(set(normalized)) == len(normalized),
            f"{where}: empty or duplicate finding")


def work_lineages():
    by_book = {}
    for name in ("works.json", "works-web.json"):
        path = ROOT / "scripts/lineage-entries/registry" / name
        if path.is_file():
            for work in json.loads(path.read_text(encoding="utf-8"))["works"]:
                by_book.setdefault(work["title"], set()).update(work["lineages"])
    return by_book


def validate(data, sources):
    owners = work_lineages()
    require(data.get("version") == "r1097-1", "unexpected version")
    require(set(data["schools"]) == SCHOOLS, "expected the six school codes")
    counts = {}
    row_ids = set()
    for school, rows in data["schools"].items():
        count = Counter(concepts=0, criteria=0, findings=0, opposing=0, quoted=0,
                        descriptions=0, descriptionCriteria=0, descriptionFindings=0, descriptionQuoted=0)
        require(rows, f"{school}: no concepts")
        for row in rows:
            key = row["id"]
            require(nonblank(key) and key not in row_ids, f"duplicate row: {key}")
            row_ids.add(key)
            for field in ("scope", "concept", "note"):
                require(nonblank(row.get(field)), f"{key}: missing {field}")
            description = row["kind"] in DESCRIPTION_KINDS
            require(row["kind"] in {"lens", "stage", "mechanism", "premise"} | DESCRIPTION_KINDS, f"{key}: invalid kind")
            if description:
                # 病/证描述（r1097）：可核表现取自本派原著；病另带专论此病的篇名。
                sections = row.get("sections", [])
                require(isinstance(sections, list) and all(map(nonblank, sections)), f"{key}: invalid sections")
                require(row["kind"] == "disease" or not sections, f"{key}: sections only for diseases")
                # 描述只取本派原著：不借别派、不用现代教材。
                require(all(school in owners.get(criterion["book"], set()) for criterion in row["criteria"]),
                        f"{key}: description cites a book outside {school}")
                before = count.copy()
            else:
                require(row["dimensions"] and all(map(nonblank, row["dimensions"])), f"{key}: no dimensions")
            criteria = row["criteria"]
            require(criteria, f"{key}: no criteria")
            criterion_ids = []
            voices = set()
            for criterion in criteria:
                check_evidence(criterion, criterion["id"], sources, findings_required=True)
                criterion_ids.append(criterion["id"])
                voices.add((criterion["speaker"], criterion["stance"]))
                count.update(criteria=1, findings=len(criterion["findings"]), quoted=1)
            supports = row["supportGroups"]
            links = [support["criterionId"] for support in supports]
            require(len(criterion_ids) == len(set(criterion_ids)) and links == criterion_ids,
                    f"{key}: support groups must link each criterion once in order")
            require(all(nonblank(group["context"]) for group in supports),
                    f"{key}: missing support context")
            if not description or "speakerAndStance" in row:
                require(voices == {(voice["speaker"], voice["stance"]) for voice in row["speakerAndStance"]},
                        f"{key}: speaker or stance differs from supporting evidence")
            if description:
                # 运行时只在同一段原文里计数，阈值取 max(2, minFindings)；够不着阈值的描述永不生效。
                threshold = max(2, row["minFindings"])
                require(any(len(criterion["findings"]) >= threshold for criterion in criteria),
                        f"{key}: description needs {threshold} observable findings in one passage")
                require(row["kind"] == "pattern" or sum(len(c["findings"]) for c in criteria) >= 3,
                        f"{key}: disease description needs 3 observable findings")
            aliases = row["aliases"]
            require(aliases and len(aliases) == len(set(aliases))
                    and set(aliases) == set(row["aliasEvidence"]), f"{key}: missing alias evidence")
            for alias in aliases:
                ev = row["aliasEvidence"][alias]
                where = f"{key}: alias {alias}"
                check_evidence(ev, where, sources)
                require(nonblank(alias) and alias in re.sub(r"\s+", "", ev["quote"]),
                        f"{where}: spelling absent")
                count.update(quoted=1)
            for field in BOUNDARY_FIELDS:
                groups = row.get(field, []) if description else row[field]
                require(isinstance(groups, list), f"{key}: {field} must be a list")
                for idx, group in enumerate(groups, 1):
                    where = f"{key}.{field}[{idx}]"
                    require(nonblank(group.get("context")), f"{where}: missing scope")
                    ev = group["evidence"]
                    check_evidence(ev, where, sources, findings_required=True)
                    if field == "opposingGroups":
                        require(ev["findings"], f"{where}: no opposing observation quoted")
                        count.update(opposing=1)
                    count.update(quoted=1)
            minimum = row["minFindings"]
            minimum_ev = row["minFindingsEvidence"]
            require(type(minimum) is int and minimum > 0, f"{key}: invalid minFindings")
            if minimum_ev is None and description:
                require(minimum >= 2, f"{key}: description minFindings below 2")
            elif minimum_ev is None:
                require(minimum == 2 and "默认 2" in row["note"], f"{key}: default 2 must be explicit")
            else:
                check_evidence(minimum_ev, f"{key}: minFindings", sources)
                count.update(quoted=1)
            if description:
                gained = count - before
                count.update(descriptions=1, descriptionCriteria=gained["criteria"],
                             descriptionFindings=gained["findings"], descriptionQuoted=gained["quoted"])
                for field in ("criteria", "findings", "quoted", "opposing"):
                    count[field] -= gained[field]
            else:
                count.update(concepts=1)
        counts[school] = count
    all_criteria = {c["id"] for rows in data["schools"].values() for row in rows for c in row["criteria"]}
    reference_only = data["referenceOnlyCriteria"]
    require(len(reference_only) == len(set(reference_only)) and set(reference_only) <= all_criteria,
            "invalid referenceOnlyCriteria")
    by_id = {row["id"]: row for rows in data["schools"].values() for row in rows}
    for key, groups in data["runtimeOpposingGroups"].items():
        require(key in by_id, f"{key}: unknown opposing concept")
        findings = {item for g in by_id[key]["opposingGroups"] for item in g["evidence"]["findings"]}
        for group in groups:
            require(bool(group) and len(set(group)) == len(group) and set(group) <= findings,
                    f"{key}: unquoted or duplicated runtime opposition")
    for school, rows in data["schools"].items():
        cases = [e["quote"] for row in rows for e in [
            *row["criteria"], *row["aliasEvidence"].values(),
            *(group["evidence"] for field in BOUNDARY_FIELDS for group in row.get(field, [])),
        ]]
        for row in rows:
            for group in data["runtimePremises"].get(row["id"], []):
                require(bool(group) and len(set(group)) == len(group) and all(
                    any(without_layout(term) in without_layout(quote) for quote in cases) for term in group
                ), f"{school}.{row['id']}: undocumented runtime premise {group}")
    require(set(data["runtimePremises"]) <= by_id.keys(), "unknown runtime premise concept")
    return counts


def demonstrate_failures(data, sources):
    def rejects(label, mutate, expected):
        damaged = copy.deepcopy(data)
        mutate(damaged["schools"]["support-yang"][0])
        try:
            validate(damaged, sources)
        except InvalidTable as exc:
            require(expected in str(exc), f"{label}: wrong rejection: {exc}")
            print(f"反证通过 {label} — {exc}")
        else:
            raise InvalidTable(f"{label}: mutated input passed")

    rejects("篡改原句", lambda r: r["criteria"][0].update(quote="此句特为反证而造"), "quote absent")
    rejects("移走行号", lambda r: r["criteria"][0].update(line=30), "quote absent")
    rejects("移入同书别段表现", lambda r: r["criteria"][0]["findings"].append("四肢冷如冰"), "finding absent")
    rejects("移入异支相斥项", lambda r: r["opposingGroups"][0]["evidence"]["findings"].append("喜热汤"), "finding absent")
    rejects("清空有据的相斥组", lambda r: r["opposingGroups"][0]["evidence"].update(findings=[]), "no opposing observation")
    rejects("改写原著词面", lambda r: r["aliasEvidence"]["阳虚"].update(quote="辨认一切阴虚证法", line=101), "spelling absent")
    rejects("错接支持分支", lambda r: r["supportGroups"][0].update(criterionId="sy-yang-2"), "support groups")
    rejects("换说话者", lambda r: r["speakerAndStance"][0].update(speaker="吴佩衡"), "speaker or stance")
    rejects("缺少原文却提高默认项数", lambda r: r.update(minFindings=3), "default 2")
    rejects("更换来源文件", lambda r: r["criteria"][0].update(file="/not-a-source.txt"), "different source file")
    rejects("空的适用范围", lambda r: r.update(scope=""), "missing scope")
    rejects("错概念类型", lambda r: r.update(kind="generic"), "invalid kind")
    rejects("重复概念编号", lambda r: r.update(id=""), "duplicate row")
    rejects("漏观察维度", lambda r: r.update(dimensions=[]), "no dimensions")
    rejects("漏支持条文", lambda r: r.update(criteria=[]), "no criteria")
    rejects("漏支持语境", lambda r: r["supportGroups"][0].update(context=""), "missing support context")
    rejects("漏观测项录入字段", lambda r: r["criteria"][0].pop("findings"), "missing findings")
    rejects("重复观测项", lambda r: r["criteria"][0]["findings"].append(r["criteria"][0]["findings"][0]),
            "duplicate finding")
    rejects("超范围行号", lambda r: r["criteria"][0].update(line=0), "invalid line")
    rejects("漏别名出处", lambda r: r["aliasEvidence"].pop("阳虚"), "missing alias evidence")
    rejects("伪造例外", lambda r: r["exceptions"][0]["evidence"].update(quote="这不是录文"), "quote absent")
    rejects("空必要前提语境", lambda r: r["necessaryPremises"][0].update(context=""), "missing scope")
    rejects("移走原著署名", lambda r: r["criteria"][0].update(speaker=""), "missing speaker")
    rejects("把布尔值当作条数", lambda r: r.update(minFindings=True), "invalid minFindings")


def demonstrate_description_failures(data, sources):
    def rejects(label, mutate, expected):
        damaged = copy.deepcopy(data)
        rows = damaged["schools"]["nourish-yin-danxi"]
        disease = next(row for row in rows if row["kind"] == "disease" and row.get("sections"))
        pattern = next(row for row in rows if row["kind"] == "pattern")
        mutate(disease, pattern)
        try:
            validate(damaged, sources)
        except InvalidTable as exc:
            require(expected in str(exc), f"{label}: wrong rejection: {exc}")
            print(f"描述反证通过 {label} — {exc}")
        else:
            raise InvalidTable(f"{label}: mutated input passed")

    rejects("描述改一字", lambda d, p: d["criteria"][0].update(quote=next(
        d["criteria"][0]["quote"].replace(ch, "鼠" if ch != "鼠" else "猫", 1)
        for ch in d["criteria"][0]["quote"] if "\u4e00" <= ch <= "\u9fff")), "quote absent")
    rejects("描述表现不在引文", lambda d, p: d["criteria"][0]["findings"].append("四肢冷如冰"), "finding absent")
    rejects("描述借别派书", lambda d, p: d["criteria"][0].update(book="伤寒论"), "description cites a book outside")
    rejects("描述够不着阈值", lambda d, p: [c.update(findings=c["findings"][:1]) for c in d["criteria"]], "observable findings in one passage")
    rejects("证带篇名", lambda d, p: p.update(sections=["中风"]), "sections only for diseases")
    rejects("描述缺说话者", lambda d, p: d["criteria"][0].update(speaker=""), "missing speaker")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--counterexamples", action="store_true", help="exercise rejected data mutations")
    args = parser.parse_args()
    data = json.loads(TABLE.read_text(encoding="utf-8"))
    missing = [book for book, edition in data["sources"].items() if not (ROOT / edition["file"]).is_file()]
    if missing:
        print(f"跳过古籍逐字核验：本地缺少录文（{'、'.join(missing)}）")
        return
    sources = load_sources(data["sources"])
    counts = validate(data, sources)
    for school, c in counts.items():
        print(f"{school}: {c['concepts']} 概念，{c['criteria']} 条 criteria，{c['findings']} 项 findings，"
              f"{c['opposing']} 个相斥组，{c['quoted']} 处引文校验")
    total = sum(counts.values(), Counter())
    print(f"全部通过：{total['concepts']} 概念，{total['criteria']} 条 criteria，{total['findings']} 项 findings，"
          f"{total['opposing']} 个相斥组，{total['quoted']} 处引文校验")
    print(f"病证描述全部通过：{total['descriptions']} 概念，{total['descriptionCriteria']} 条 criteria，"
          f"{total['descriptionFindings']} 项 findings，{total['descriptionQuoted']} 处引文校验")
    if args.counterexamples:
        demonstrate_failures(data, sources)
        demonstrate_description_failures(data, sources)


if __name__ == "__main__":
    try:
        main()
    except (InvalidTable, OSError, KeyError, TypeError, ValueError) as error:
        print(f"校验失败：{error}", file=sys.stderr)
        sys.exit(1)
