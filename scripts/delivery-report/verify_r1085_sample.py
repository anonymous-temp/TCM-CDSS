"""Check the client edition against the approved layout, the reviewed cases and the rendered PDF."""
import argparse
from collections import Counter
from copy import deepcopy
import hashlib
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from lxml import etree

from format_r1085_sample import PARA_ID, TEMPLATE_SHA, blocks, cases_in_template, rows, tables
from publish_r1085 import CASES, build as build_clinical_copy
from verify import INPUT, REVIEW, W, clinical_text, compact, product_rows, read_sections, require, text


def body_in(archive):
    return etree.fromstring(archive.read("word/document.xml")).find(W + "body")


def appearance(element):
    node = deepcopy(element)
    for p in node.iter(W + "p"):
        p.attrib.pop(PARA_ID, None)
    return etree.tostring(node, method="c14n", exclusive=True)


def table_format(table):
    return tuple(appearance(table.find(W + name)) for name in ("tblPr", "tblGrid"))


def field_names(table):
    return [row[0] for row in rows(table)]


def check_case(key, original, case, sample):
    title = text(original["heading"][0]).replace(f"　{key}　", "　", 1)
    require(text(case["heading"][0]) == title, f"{key} 病例标题不符")
    for s in [INPUT, "output", *range(1, 15), REVIEW]:
        require(text(case[s][0]) == text(sample[0][s][0]), f"{key} {s} 栏目标题变化")
        allowed = {table_format(t) for ref in sample for t in tables(ref[s])}
        require(all(table_format(t) in allowed for t in tables(case[s])), f"{key} {s} 表格格式或列宽不符")
    inputs = tables(case[INPUT])[0]
    require(field_names(inputs) == field_names(tables(sample[0][INPUT])[0]), f"{key} 输入字段或顺序不符")
    src = dict(rows(tables(original[INPUT])[0]))
    for field, value in rows(inputs):
        expected = src[field]
        if field == "现病史" and "体格检查" in src:
            expected += "\n查体：" + src["体格检查"]
        require(expected == value, f"{key} {field} 病历内容不符")
    require(appearance(tables(case[REVIEW])[0]) == appearance(tables(sample[0][REVIEW])[0]),
            f"{key} 空白评审表与样张不符")

    # The source has a few additional fields. Check their contents in their new locations.
    for n in (3, 4, 6, 12, 14):
        (table,) = tables(case[n])
        require(field_names(table) == field_names(tables(sample[0][n])[0]), f"{key} 第{n}栏字段不符")
        values = dict(rows(table))
        old = dict(rows(tables(original[n])[0]))
        for field, value in old.items():
            if field == "判断状态":
                if value != "考虑":
                    require(all(term in values["诊断"] for term in value.split("，")), f"{key} 诊断限定语缺失")
                else:
                    require(re.search("考虑|待查|疑|可能|待评估", values["诊断"]), f"{key} 初步诊断缺少限定")
            elif field == "治法说明":
                require(value in values["治法"], f"{key} 治法依据缺失")
            else:
                require(value in values[field], f"{key} {field} 有变化")
        if n == 3:
            for alternative in rows(tables(original[3])[1])[1:]:
                require(all(v.rstrip("。") in values["辨证依据"] for v in alternative), f"{key} 辨证依据缺失")
    for n in (5, 7, 9):
        require([rows(t) for t in tables(original[n])] == [rows(t) for t in tables(case[n])],
                f"{key} 第{n}栏表格内容不符")
    old_ext = [row for t in tables(original[11]) for row in rows(t)]
    require(len(tables(case[11])) <= 1 and old_ext == [row for t in tables(case[11]) for row in rows(t)],
            f"{key} 外治项目或顺序不符")
    old_rx, rx = tables(original[8]), tables(case[8])
    require(len(old_rx) == len(rx) and [rows(t) for t in old_rx[:2]] == [rows(t) for t in rx[:2]],
            f"{key} 方名、出处或逐味药表不符")
    if rx:
        details = dict(rows(rx[-1]))
        allowed = [field_names(tables(ref[8])[-1]) for ref in sample]
        require(field_names(rx[-1]) in allowed, f"{key} 煎服法字段或顺序不符")
        for field, value in rows(old_rx[-1]):
            dest = "慎用与不适用" if field == "儿童用药说明" else field
            require(value in details[dest], f"{key} {field} 缺失")
    for n in (2, 5, 8, 9, 10, 11, 13):
        rendered = clinical_text(case[n])
        if key == "D029" and n == 10:
            rendered = clinical_text(case[13])
        for p in blocks(original[n]):
            if p.tag == W + "p":
                expected = "待核实：" if text(p) == "补充评估" else text(p)
                require(expected in rendered, f"{key} 第{n}栏缺少原有说明 {expected[:28]}")
    questions = [text(p) for p in blocks(original[1])]
    actual = [text(p) for p in blocks(case[1])]
    if len(questions) == 3:
        require(actual == ["系统" + questions[0], questions[1], text(sample[0][1][-1])], f"{key} 追问不符")
    else:
        urgent = key in {"D014", "D096", "D097", "D098", "D099", "D100"}
        reason = "已识别急危重情况，应先按急症处置，本轮不再追问。" if urgent else "已有资料可供下一步评估，本轮暂无需再追问的事项。"
        require(questions == ["无补充提问。"] and actual == [reason], f"{key} 无追问说明不符")
    if key == "D029":
        require(not tables(case[10]) and text(case[10][1]) == text(sample[1][10][1]), "西药列入了中成药")
        medicine = product_rows(original[10], ["药名", "针对的问题"])[0]
        require(all(v in clinical_text(case[13]) for cell in medicine for v in cell.splitlines()), "西药说明不完整")
    else:
        require([rows(t) for t in tables(original[10])] == [rows(t) for t in tables(case[10])], f"{key} 制剂内容不符")
    if key in ("D003", "D032", "D034"):
        rx_text = clinical_text(case[8])
        require(rx_text.index("本方暂缓调配") < rx_text.index("药名 ｜ 剂量"), f"{key} 调配限制错位")


def check_word(template, source, word):
    require(hashlib.sha256(template.read_bytes()).hexdigest() == TEMPLATE_SHA, "样张版本不符")
    with ZipFile(template) as approved, ZipFile(word) as delivery:
        require(delivery.testzip() is None and approved.namelist() == delivery.namelist(), "Word 压缩包异常")
        for name in approved.namelist():
            if name != "word/document.xml" and not name.startswith("docProps/"):
                require(approved.read(name) == delivery.read(name), f"样张资源有变化 {name}")
        ref, body = body_in(approved), body_in(delivery)
    require(appearance(ref[0]) == appearance(body[0]) and appearance(ref[-1]) == appearance(body[-1]),
            "首页标题、纸张或页边距有变化")
    ids = [p.get(PARA_ID) for p in body.iter(W + "p")]
    require(None not in ids and len(set(ids)) == len(ids), "Word 段落标识重复")
    sample, cases = cases_in_template(ref), cases_in_template(body)
    original = read_sections(source, CASES, with_review_form=False)
    require(len(cases) == len(CASES), "病例数不符")
    for key, case in zip(CASES, cases):
        check_case(key, original[key], case, sample)
    return cases


def pdf_pages(path):
    x = "{http://www.w3.org/1999/xhtml}"
    raw = subprocess.check_output(["pdftotext", "-raw", str(path), "-"], text=True).rstrip("\f").split("\f")
    with subprocess.Popen(["pdftotext", "-bbox-layout", str(path), "-"], stdout=subprocess.PIPE) as command:
        for number, (_, page) in enumerate(etree.iterparse(command.stdout, events=("end",), tag=x + "page",
                                                           no_network=True, resolve_entities=False), 1):
            width, height = float(page.get("width")), float(page.get("height"))
            require(594 < width < 596 and 841 < height < 843, f"PDF 第{number}页不是样张的A4纵向")
            words = []
            for line in page.iter(x + "line"):
                y = float(line.get("yMin"))
                # Exclude the running header and footer, which the template places in its margins.
                if 50 < y < height - 50:
                    require(45 < float(line.get("xMin")) <= float(line.get("xMax")) < width - 39
                            and float(line.get("yMax")) < height - 45, f"PDF 第{number}页文字越界")
                    words.extend(t.text or "" for t in line.iter(x + "word"))
            content = compact("".join(words))
            require(content and "\ufffd" not in content, f"PDF 第{number}页为空或文字损坏")
            yield content, compact(raw[number - 1])
            page.clear()
            while page.getprevious() is not None:
                del page.getparent()[0]
        require(command.wait() == 0 and number == len(raw), "PDF 抽取未完成")


def check_pdf(pdf, cases):
    grouped = []
    page_count = 0
    for body, raw in pdf_pages(pdf):
        page_count += 1
        if "一、输入病历" in body:
            grouped.append([])
        require(grouped, "PDF 首页缺少病例输入")
        grouped[-1].append((body, raw))
    require(len(grouped) == len(CASES), "PDF 病例数量不符")
    paragraphs = 0
    for key, group, case in zip(CASES, grouped, cases):
        body = "".join(p[0] for p in group)
        raw = "".join(p[1] for p in group)
        form = group[-1][0]
        require(form.startswith("三、评审栏") and "总体意见" in form and form.count("□") == 38
                and body.count("三、评审栏") == 1, f"{key} 评审栏未完整独占一页")
        sections = []
        for stream in (body, raw):
            starts = []
            for nodes in case.values():
                heading = compact(text(nodes[0]))
                pos = stream.find(heading, starts[-1] + 1 if starts else 0)
                require(pos >= 0, f"{key} PDF 标题丢失或乱序 {heading}")
                starts.append(pos)
            sections.append([stream[a:b] for a, b in zip(starts, starts[1:] + [len(stream)])])
        for nodes, section, raw_section in zip(case.values(), *sections):
            expected = [line for node in nodes for p in node.iter(W + "p") if (line := compact(text(p)))]
            for line in expected:
                require(line in section or line in raw_section, f"{key} PDF 找不到完整文字 {line[:75]}")
            # PDF reading order can place the rightmost cell after the next
            # heading. Check both geometric and content-stream order.
            chars = Counter("".join(expected))
            missing = (chars - Counter(section)) & (chars - Counter(raw_section))
            require(not missing, f"{key} PDF 的{text(nodes[0])}缺字 {missing}")
            paragraphs += len(expected)
    return page_count, paragraphs


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("template_docx", "reviewed_docx", "final_docx", "final_pdf"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    with TemporaryDirectory() as tmp:
        source = Path(tmp) / "clinical.docx"
        build_clinical_copy(args.reviewed_docx, source)
        cases = check_word(args.template_docx, source, args.final_docx)
        page_count, paragraphs = check_pdf(args.final_pdf, cases)
        herb_rows = sum(len(product_rows(c[8], ["药名", "剂量"])) for c in cases)
        print(f"{len(cases)}例，1400个系统输出栏目，{herb_rows}行饮片，100张空白评审表；"
              f"PDF共{page_count}页，已核对{paragraphs}段文字。")
