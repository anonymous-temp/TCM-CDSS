"""The 100-case report as data: read a typeset report into a JSON model and typeset a model in the client's sample layout.

    python3 cases_model.py extract <report.docx> <cases.json>
    python3 cases_model.py render  <sample-template.docx> <cases.json> <report.docx>

The model holds only content (case heading, input fields and the 14 output sections as paragraphs and tables).
Layout, fonts, headings and the blank review form always come from the client's confirmed five-case sample.
"""
import argparse
from copy import deepcopy
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile

from lxml import etree

import format_r1085_sample
from format_r1085_sample import (CASES, PARA_ID, TEMPLATE_SHA, SampleLayout, blocks, cases_in_template, fields_like,
                                 paragraph, rows, table_like, tables)
from publish_r1085 import xml_bytes
from verify import INPUT, REVIEW, W, read_sections, require, text

UNANSWERED = "以下结果是在未补充这项信息的情况下给出的。"
PENDING = "待核实："


def kind_of(p):
    """normal | bullet (list item) | emph (whole line bold) | label (bold "标签：" then plain text)."""
    if p.find(W + "pPr/" + W + "pStyle") is not None:
        return "bullet"
    bold = [r.find(W + "rPr/" + W + "b") is not None for r in p.findall(W + "r") if r.findtext(W + "t")]
    if bold == [True]:
        return "emph"
    return "label" if bold[:1] == [True] else "normal"


def block_model(node):
    if node.tag == W + "tbl":
        return {"rows": rows(node)}
    return {"p": text(node), "k": kind_of(node)}


def extract(report):
    with ZipFile(report) as archive:
        body = etree.fromstring(archive.read("word/document.xml")).find(W + "body")
    result = []
    for number, case in enumerate(cases_in_template(body), start=1):
        result.append({
            "id": f"D{number:03d}",
            "heading": text(case["heading"][0]),
            "input": rows(tables(case[INPUT])[0]),
            "sections": {str(n): [block_model(b) for b in blocks(case[n])] for n in range(1, 15)},
        })
    return result


class ModelLayout(SampleLayout):
    def line(self, n, index, block):
        value, kind = block["p"], block["k"]
        if n == 1:
            if kind == "label":
                return paragraph(self.first[1][1 if index == 0 else 2], value)
            return deepcopy(self.first[1][3]) if value == UNANSWERED else paragraph(self.second[1][1], value)
        if n == 5 and value == PENDING:
            return deepcopy(self.emphasis)
        if kind == "bullet":
            return paragraph(self.bullet, value)
        if kind == "emph":
            return paragraph(self.emphasis, value)
        if kind == "label":
            return paragraph(self.first[11][-1], value)
        return paragraph(self.second[10][1] if n in (9, 10) else self.normal, value)

    def grid(self, n, data):
        head = data[0][0]
        if n in (3, 4, 6, 12, 14):
            return [fields_like(self.table[n][0], dict(data), keep_together=n == 14)]
        if n == 5:
            if head == "总体病机":
                return [fields_like(self.table[5][0], dict(data))]
            return [deepcopy(self.gap), table_like(self.table[5][1], data, grid=True)]
        if n == 7:
            ref = tables(self.second[7])[0] if len(data[0]) == 4 else self.table[7][0]
            return [table_like(ref, data, grid=True, keep_together=True)]
        if n == 8:
            if head == "方名":
                return [fields_like(self.table[8][0], dict(data))]
            if head == "药名":
                return [deepcopy(self.gap), table_like(self.table[8][1], data, grid=True)]
            require(head == "剂数", f"饮片表结构异常 {head}")
            ref = self.second[8] if any(row[0] == "慎用与不适用" for row in data) else self.first[8]
            return [deepcopy(self.gap), fields_like(tables(ref)[2], dict(data))]
        if n in (9, 10):
            return [table_like(self.table[n][0], data, grid=True)]
        require(n == 11, f"栏目 {n} 不应有表格")
        return [table_like(self.table[11][0], data)]

    def section(self, n, content):
        result = []
        for index, block in enumerate(content):
            result.extend(self.grid(n, block["rows"]) if "rows" in block else [self.line(n, index, block)])
        return result

    def case(self, model, last):
        yield paragraph(self.first["heading"][0], model["heading"])
        yield deepcopy(self.first[INPUT][0])
        yield fields_like(self.table[INPUT][0], dict(model["input"]))
        yield deepcopy(self.gap)
        yield deepcopy(self.first["output"][0])
        for n in range(1, 15):
            yield deepcopy(self.first[n][0])
            yield from self.section(n, model["sections"][str(n)])
        form_heading = deepcopy(self.first[REVIEW][0])
        form_heading.find(W + "pPr/" + W + "pStyle").addnext(etree.Element(W + "pageBreakBefore"))
        yield form_heading
        yield deepcopy(self.table[REVIEW][0])
        yield deepcopy(self.last_paragraph if last else self.first[REVIEW][-1])


class DraftLayout(SampleLayout):
    """The sample layout for a draft that render.mjs wrote straight from archived responses (no editorial copy)."""

    def questions(self, case):
        lines = [text(p) for p in blocks(case[1])]
        if len(lines) == 1:
            urgent = any(text(p).startswith("发现急危重征象") for p in blocks(case[2]))
            return [paragraph(self.second[1][1], "已识别急危重情况，应先按急症处置，本轮不再追问。" if urgent
                              else "系统判断病历信息已足够，未提问。")]
        question, choices, unanswered = lines
        require(question.startswith("系统提问：") and choices.startswith("可选回答："), "追问格式异常")
        return [paragraph(self.first[1][1], question), paragraph(self.first[1][2], choices), deepcopy(self.first[1][3])]

    def diagnoses(self, case, n):
        if n != 4:
            return super().diagnoses(case, n)
        values = dict(rows(tables(case[4])[0]))
        values.pop("判断状态", None)  # the sample prints the returned name only; "待查" is already part of it
        return fields_like(self.table[4][0], values)

    def mechanism(self, section):
        facts, links, *notes = blocks(section)
        result = [fields_like(self.table[5][0], dict(rows(facts))), deepcopy(self.gap),
                  table_like(self.table[5][1], rows(links), grid=True)]
        if notes:
            require(text(notes[0]) == PENDING and len(notes) > 1, "病机待核实段异常")
            result.append(deepcopy(self.emphasis))
            result.extend(paragraph(self.bullet, text(n)) for n in notes[1:])
        return result


    def output(self, case, n):
        content = blocks(case[n])
        if n == 10:  # a western medicine the platform listed stays in this section as it was returned
            return [table_like(self.table[10][0], rows(b), grid=True) if b.tag == W + "tbl"
                    else paragraph(self.second[10][1], text(b)) for b in content]
        if n == 13:
            return [paragraph(self.bullet, text(p)) for p in content]
        return super().output(case, n)


def typeset_draft(template, draft, target):
    """render.mjs draft (one Word section per case, with its own review form) -> the client's sample layout."""
    original = format_r1085_sample.read_sections, format_r1085_sample.SampleLayout

    def without_form(path, keys, *, with_review_form=True):
        cases = read_sections(path, keys, with_review_form=True)
        for case in cases.values():
            case.pop(REVIEW, None)
        return cases
    format_r1085_sample.read_sections, format_r1085_sample.SampleLayout = without_form, DraftLayout
    try:
        format_r1085_sample.format_document(template, draft, target)
    finally:
        format_r1085_sample.read_sections, format_r1085_sample.SampleLayout = original


def render(template, cases, target, title="中医辅助诊疗系统　100例标准模拟病例诊疗报告", note=None):
    require(hashlib.sha256(template.read_bytes()).hexdigest() == TEMPLATE_SHA, "样张与已确认版本不符")
    with ZipFile(template) as archive:
        document = etree.fromstring(archive.read("word/document.xml"))
        body = document.find(W + "body")
        layout = ModelLayout(body)
        head, section_props = body[0], body[-1]
        for child in list(body):
            body.remove(child)
        body.append(head)
        if note:  # what this document is, stated on its first page (e.g. a corrected reference draft, not raw output)
            body.append(paragraph(layout.normal, note))
        for index, model in enumerate(cases):
            body.extend(layout.case(model, index == len(cases) - 1))
        body.append(section_props)
        for number, p in enumerate(body.iter(W + "p"), start=1):
            p.set(PARA_ID, f"{number:08X}")
        core = etree.fromstring(archive.read("docProps/core.xml"))
        core.find("{http://purl.org/dc/elements/1.1/}title").text = title
        for old in core.xpath("*[local-name()='lastModifiedBy' or local-name()='modified']"):
            core.remove(old)
        app = etree.fromstring(archive.read("docProps/app.xml"))
        for old in app.xpath("*[local-name()='Pages' or local-name()='TotalTime']"):
            app.remove(old)
        custom = etree.fromstring(archive.read("docProps/custom.xml"))
        for old in custom.xpath("*[@name='ICV']"):
            custom.remove(old)
        changed = {"word/document.xml": document, "docProps/core.xml": core,
                   "docProps/app.xml": app, "docProps/custom.xml": custom}
        with ZipFile(target, "x") as final:
            for entry in archive.infolist():
                final.writestr(entry, xml_bytes(changed[entry.filename]) if entry.filename in changed else archive.read(entry))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    one = commands.add_parser("extract")
    one.add_argument("report", type=Path)
    one.add_argument("cases", type=Path)
    two = commands.add_parser("render")
    two.add_argument("template", type=Path)
    two.add_argument("cases", type=Path)
    two.add_argument("report", type=Path)
    two.add_argument("--note", help="one line printed under the title that says what this document is")
    three = commands.add_parser("typeset-draft")
    three.add_argument("template", type=Path)
    three.add_argument("draft", type=Path)
    three.add_argument("report", type=Path)
    args = parser.parse_args()
    if args.command == "typeset-draft":
        typeset_draft(args.template, args.draft, args.report)
    elif args.command == "extract":
        args.cases.write_text(json.dumps(extract(args.report), ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    else:
        render(args.template, json.loads(args.cases.read_text(encoding="utf-8")), args.report, note=args.note)
