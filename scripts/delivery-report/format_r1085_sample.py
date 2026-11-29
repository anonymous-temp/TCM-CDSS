"""Typeset the reviewed R1085 cases in the client's approved five-case Word template."""
import argparse
from copy import deepcopy
import hashlib
import os
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from lxml import etree

from publish_r1085 import CASES, build as build_clinical_copy, xml_bytes
from verify import INPUT, REVIEW, W, read_sections, require, text


TEMPLATE_SHA = "79e284a01ebaa4472b1bfd36b25d932a4595829129d178a8aefd3759a33e0b81"
PARA_ID = "{http://schemas.microsoft.com/office/word/2010/wordml}paraId"
XML_SPACE = "{http://www.w3.org/XML/1998/namespace}space"
STRUCTURE = ["heading", INPUT, "output", *range(1, 15), REVIEW]
PARTS = {"一、输入病历": INPUT, "二、系统输出": "output", "三、评审栏": REVIEW}


def cases_in_template(body):
    """The approved file uses numeric style IDs and one directly formatted heading."""
    cases = []
    for node in body:
        if node.tag == W + "sectPr":
            continue
        line = text(node) if node.tag == W + "p" else ""
        if re.match(r"^病例[一二三四五六七八九十百]+　", line):
            cases.append({})
            section = "heading"
        elif line in PARTS:
            section = PARTS[line]
        elif re.match(r"^(?:[1-9]|1[0-4])\. ", line):
            section = int(line.split(".", 1)[0])
        if cases:
            cases[-1].setdefault(section, []).append(node)
    require(all(list(case) == STRUCTURE for case in cases), "病例栏目缺失或乱序")
    return cases


def rows(table):
    return [[text(cell) for cell in row.findall(W + "tc")] for row in table.findall(W + "tr")]


def tables(section):
    return [node for node in section if node.tag == W + "tbl"]


def blocks(section):
    return [n for n in section[1:] if n.tag == W + "tbl" or text(n).strip()]


def paragraph(ref, value, fallback=None):
    """Reuse the sample's paragraph and run properties, including bold inline labels."""
    result = deepcopy(ref)
    for child in list(result):
        if child.tag != W + "pPr":
            result.remove(child)
    if not value:
        return result
    runs = [r for r in ref.findall(W + "r") if r.findtext(W + "t")]
    if not runs:
        require(fallback is not None, "缺少表格正文字符样式")
        runs = [fallback]
    pieces = [(runs[0], value)]
    if len(runs) > 1 and runs[0].find(W + "rPr/" + W + "b") is not None and runs[-1].find(W + "rPr/" + W + "b") is None:
        label = re.match(r"^[^：。；\n]{1,16}：", value)
        pieces = [(runs[0], label[0]), (runs[-1], value[label.end():])] if label else [(runs[-1], value)]
    for model, piece in pieces:
        if not piece:
            continue
        run = etree.SubElement(result, W + "r")
        props = model.find(W + "rPr")
        if props is not None:
            run.append(deepcopy(props))
        t = etree.SubElement(run, W + "t")
        if piece != piece.strip():
            t.set(XML_SPACE, "preserve")
        t.text = piece
    return result


def fill_cell(cell, value, fallback):
    refs = cell.findall(W + "p")
    labels = {text(p).partition("：")[0]: p for p in refs if "：" in text(p)}
    for p in refs:
        cell.remove(p)
    for line in value.split("\n"):
        key = line.partition("：")[0]
        cell.append(paragraph(labels.get(key, refs[0]), line, fallback))


def table_like(ref, data, *, grid=False, keep_together=False):
    result = deepcopy(ref)
    models = result.findall(W + "tr")
    for row in models:
        result.remove(row)
    # Some sample cells (e.g. herbs with no special preparation) are intentionally empty.
    data_model = models[1] if grid else models[0]
    fallback = data_model.findall(W + "tc")[0 if grid else 1].find(W + "p/" + W + "r")
    keys = {text(row.find(W + "tc")): row for row in models}
    if grid:
        require(data[0] == rows(ref)[0], f"列标题与样张不符 {data[0]}")
        result.append(models[0])
    for values in (data[1:] if grid else data):
        row = deepcopy(data_model if grid else keys.get(values[0], data_model))
        cells = row.findall(W + "tc")
        require(len(values) == len(cells), f"列数与样张不符 {values[0]}")
        for cell, value in zip(cells, values):
            if text(cell) != value:
                fill_cell(cell, value, fallback)
        result.append(row)
    if keep_together:
        # These short tables fit on a single page. Keeping their rows together
        # prevents Writer from clipping rows that fall exactly on a page boundary.
        for row in result.findall(W + "tr")[:-1]:
            for props in row.iter(W + "pPr"):
                props.insert(0, etree.Element(W + "keepNext"))
    return result


def fields_like(ref, values, *, keep_together=False):
    labels = [row[0] for row in rows(ref)]
    require(set(labels) == set(values), f"字段与样张不符 {set(labels) ^ set(values)}")
    return table_like(ref, [(key, values[key]) for key in labels], keep_together=keep_together)


def diagnosis(name, status):
    if status == "考虑":
        return name if re.search("待查|待评估|疑|考虑|可能", name) else "考虑" + name
    qualifiers = "，".join(s for s in status.split("，") if s not in name)
    return f"{name}（{qualifiers}）" if qualifiers else name


def western_medicine_notes(section):
    table, note = blocks(section)
    header, (drug, indication, instructions) = rows(table)
    require(header == ["药名", "针对的问题", "使用说明"] and drug.startswith("铝碳酸镁片"), "西药候选不符")
    return [f"西药候选：{drug}，针对{indication}。{text(note)}", *instructions.split("\n")]


class SampleLayout:
    def __init__(self, body):
        cases = cases_in_template(body)
        require(len(cases) == 5, "须使用甲方确认的5例样张")
        self.first, self.second = cases[:2]
        self.table = {k: tables(v) for k, v in self.first.items()}
        self.gap = self.first[INPUT][-1]
        self.normal = self.first[2][1]
        self.bullet = self.first[13][1]
        self.emphasis = self.second[5][4]
        self.last_paragraph = cases[-1][REVIEW][-1]

    def notice(self, src):
        value = text(src)
        if value.startswith("本方暂缓调配。"):
            p = paragraph(self.emphasis, value)
            p.find(W + "pPr").insert(0, etree.Element(W + "keepNext"))
            return p
        if src.find(W + "pPr/" + W + "pStyle") is not None:
            return paragraph(self.bullet, value)
        bold = src.find(W + "r/" + W + "rPr/" + W + "b") is not None
        return paragraph(self.emphasis if bold and len(src.findall(W + "r")) == 1 else self.normal, value)

    def inputs(self, case):
        values = dict(rows(tables(case[INPUT])[0]))
        if "体格检查" in values:
            values["现病史"] += "\n查体：" + values.pop("体格检查")
        return fields_like(self.table[INPUT][0], values)

    def questions(self, case):
        lines = [text(p) for p in blocks(case[1])]
        if lines == ["无补充提问。"]:
            # The archived question plan gives two distinct reasons for proceeding.
            urgent = any(text(p).startswith("发现急危重征象，") for p in blocks(case[2]))
            reason = ("已识别急危重情况，应先按急症处置，本轮不再追问。" if urgent
                      else "已有资料可供下一步评估，本轮暂无需再追问的事项。")
            return [paragraph(self.second[1][1], reason)]
        question, choices, unanswered = lines
        require(question.startswith("提问：") and choices.startswith("可选回答：") and unanswered == "本次未获补充回答。", "追问格式异常")
        return [paragraph(self.first[1][1], "系统" + question), paragraph(self.first[1][2], choices), deepcopy(self.first[1][3])]

    def diagnoses(self, case, n):
        src = tables(case[n])
        values = dict(rows(src[0]))
        if n == 3:
            header, *alternatives = rows(src[1])
            require(header == ["辨证备选证候", "相似表现", "辨证要点"], "备选证候字段异常")
            for syndrome, similarity, evidence in alternatives:
                values["辨证依据"] += f"\n与{syndrome}鉴别：{similarity.rstrip('。')}。{evidence.rstrip('。')}。"
        elif n == 4:
            values["诊断"] = diagnosis(values["诊断"], values.pop("判断状态"))
        else:
            # 治法没有教材出处行时 render.mjs 不印「治法说明」。
            if "治法说明" in values:
                values["治法"] += "\n" + values.pop("治法说明")
        return fields_like(self.table[n][0], values)

    def mechanism(self, section):
        facts, links, *notes = blocks(section)
        result = [fields_like(self.table[5][0], dict(rows(facts))), deepcopy(self.gap),
                  table_like(self.table[5][1], rows(links), grid=True)]
        if notes:
            require(text(notes[0]) == "补充评估" and len(notes) > 1, "病机待核实段异常")
            result.append(deepcopy(self.emphasis))
            result.extend(paragraph(self.bullet, text(n)) for n in notes[1:])
        return result

    def prescription(self, section):
        result = []
        for block in blocks(section):
            if block.tag != W + "tbl":
                result.append(self.notice(block))
                continue
            data = rows(block)
            kind = data[0][0]
            if kind == "方名":
                result.append(fields_like(self.table[8][0], dict(data)))
            elif kind == "药名":
                result.extend([deepcopy(self.gap), table_like(self.table[8][1], data, grid=True)])
                if len(result) >= 3 and text(result[-3]).startswith("本方暂缓调配。"):
                    # Keep the dispensing hold immediately attached to the herb table.
                    result[-3], result[-2] = result[-2], result[-3]
            else:
                require(kind == "剂数", "饮片表结构异常")
                values = dict(data)
                child = values.pop("儿童用药说明", "")
                if child:
                    values["慎用与不适用"] = "\n".join(filter(None, (values.get("慎用与不适用"), child)))
                ref = self.second[8] if "慎用与不适用" in values else self.first[8]
                result.extend([deepcopy(self.gap), fields_like(tables(ref)[2], values)])
        return result

    def output(self, case, n):
        section = case[n]
        content = blocks(section)
        if n == 1:
            return self.questions(case)
        if n == 2:
            return [self.notice(b) for b in content]
        if n in (3, 4, 6):
            return [self.diagnoses(case, n)]
        if n == 5:
            return self.mechanism(section)
        if n == 7:
            data = rows(content[0])
            # 平台回包里「建议核实」全空时 render.mjs 不印这一栏（三栏表）：按表头栏数判断，不按最后一格。
            if len(data[0]) == 4 and any(row[-1].strip("— ") for row in data[1:]):
                return [table_like(tables(self.second[7])[0], data, grid=True, keep_together=True)]
            return [table_like(self.table[7][0], [row[:3] for row in data], grid=True, keep_together=True)]
        if n == 8:
            return self.prescription(section)
        if n in (9, 10):
            if n == 10 and text(section[0]) == "10. 西药候选":
                return [deepcopy(self.second[10][1])]
            return [table_like(self.table[n][0], rows(b), grid=True) if b.tag == W + "tbl"
                    else paragraph(self.second[10][1], text(b)) for b in content]
        if n == 11:
            projects = [r for b in tables(section) for r in rows(b)]
            result = [table_like(self.table[11][0], projects)] if projects else []
            for p in content:
                if p.tag == W + "p":
                    value = text(p)
                    ref = self.first[11][-1] if value.startswith("居家穴位保健：") else self.normal
                    result.append(paragraph(ref, value))
            return result
        if n == 13:
            result = [paragraph(self.bullet, text(p)) for p in content]
            if text(case[10][0]) == "10. 西药候选":
                result.extend(paragraph(self.bullet, line) for line in western_medicine_notes(case[10]))
            return result
        require(n in (12, 14), f"未知栏目 {n}")
        return [fields_like(self.table[n][0], dict(rows(content[0])), keep_together=n == 14)]

    def case_blocks(self, key, case):
        prefix, case_id, chief = text(case["heading"][0]).split("　", 2)
        require(key == case_id, f"病例编号不符 {key}")
        yield paragraph(self.first["heading"][0], prefix + "　" + chief)
        yield deepcopy(self.first[INPUT][0])
        yield self.inputs(case)
        yield deepcopy(self.gap)
        yield deepcopy(self.first["output"][0])
        for n in range(1, 15):
            yield deepcopy(self.first[n][0])
            yield from self.output(case, n)
        # When follow-up fills a page, a separate break paragraph can create a blank
        # sheet. Attach the same page transition to the review heading itself.
        form_heading = deepcopy(self.first[REVIEW][0])
        style = form_heading.find(W + "pPr/" + W + "pStyle")
        style.addnext(etree.Element(W + "pageBreakBefore"))
        yield form_heading
        yield deepcopy(self.table[REVIEW][0])
        yield deepcopy(self.last_paragraph if key == CASES[-1] else self.first[REVIEW][-1])


def format_document(template, source, target):
    require(hashlib.sha256(template.read_bytes()).hexdigest() == TEMPLATE_SHA, "样张与已确认版本不符")
    cases = read_sections(source, CASES, with_review_form=False)
    with ZipFile(template) as archive:
        document = etree.fromstring(archive.read("word/document.xml"))
        body = document.find(W + "body")
        layout = SampleLayout(body)
        title, section_props = body[0], body[-1]
        for child in list(body):
            body.remove(child)
        body.append(title)
        for key, case in cases.items():
            body.extend(layout.case_blocks(key, case))
        body.append(section_props)
        # WPS writes unique paragraph IDs, including on paragraphs in table cells.
        for number, p in enumerate(body.iter(W + "p"), start=1):
            p.set(PARA_ID, f"{number:08X}")
        core = etree.fromstring(archive.read("docProps/core.xml"))
        core.find("{http://purl.org/dc/elements/1.1/}title").text = "中医辅助诊疗系统　100例标准模拟病例诊疗报告"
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


def build(template, reviewed, output):
    with TemporaryDirectory(dir=output.parent) as tmp:
        work = Path(tmp)
        source, draft = work / "clinical.docx", work / "typeset.docx"
        build_clinical_copy(reviewed, source)
        format_document(template, source, draft)
        draft.chmod(0o600)
        os.link(draft, output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("template_docx", type=Path)
    parser.add_argument("reviewed_docx", type=Path)
    parser.add_argument("output_docx", type=Path)
    args = parser.parse_args()
    build(args.template_docx, args.reviewed_docx, args.output_docx)
