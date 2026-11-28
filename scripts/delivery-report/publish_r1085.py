"""Produce the presentation copy of the reviewed R1085 simulated cases."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from lxml import etree

from verify import INPUT, W, canonical, clinical_text, product_rows, read_sections, require, text

TITLE = "中医辅助诊疗系统 · 100例标准模拟病例诊疗报告"
EDITION = Path(__file__).with_name("r1085-final-copy.json")
CASES = [f"D{n:03d}" for n in range(1, 101)]
DOSE_HOLD = "暂不列量（待药师核定）"
DISPENSING = "本方含待核项目，整方须由医师、药师核实品种及剂量后再调剂。请勿自行删换药味或按原剂量使用。"
RELEASE = "完成急诊或专科评估并由医生确认解除红旗后，方可重新评估方药。本例原候选仅在配套核对表中留存。"
GATE = "原安全门控为禁止正式采纳。红旗解除前不可采纳候选方药。"
CAUTION_ONLY = {"扁豆花的药味身份须由医生核对。", "半夏曲的药味身份须由医生核对。"}
GUIDE = re.compile(r"；原方用[^；。]+为引，本例依医师核定的饮片清单调剂$")
FOOD_NOTE = re.compile(r"食疗原列“[^”]+”，含[^。]+。配方用量及与本例饮片的合计用量、联用情况待核定。日常饮食见健康调护。")


def write_text(paragraph, new):
    """Preserve unchanged runs (including separately styled prefixes and quotations)."""
    runs = list(paragraph.iter(W + "t"))
    if len(runs) > 1 and any(r.text for r in runs[1:]) and re.fullmatch(r"[^：:]{1,12}[：:]", runs[0].text or ""):
        label = re.match(r"^[^：:，。；]{1,12}[：:]", new)
        runs[0].text = label[0] if label else ""
        new = new[len(runs[0].text):]
        runs = runs[1:]
    start, end = 0, len(runs)
    while start < end and new.startswith(prefix := runs[start].text or ""):
        new = new[len(prefix):]
        start += 1
    while end > start + 1 and new.endswith(suffix := runs[end - 1].text or ""):
        if suffix:
            new = new[:-len(suffix)]
        end -= 1
    if start == len(runs):
        if new:
            runs[-1].text = (runs[-1].text or "") + new
        return
    runs[start].text = new
    for run in runs[start + 1:end]:
        run.text = ""


def display_copy(section, value):
    if section == 1:
        if value == "本次未生成追问。":
            return "无补充提问。"
        if value == "以下结果是在未补充这项信息的情况下给出的。":
            return "本次未获补充回答。"
        return re.sub(r"^(?:复核建议追问|系统提问)：", "提问：", value)
    if section == 2:
        if value == RELEASE:
            return "红旗解除前不可采纳候选方药。完成急诊或专科评估并由医师确认解除后，再评估方药。"
        if value == GATE:
            return None
        value = re.sub(r"^需优先评估：([^，。]+)相关表现需优先复核，建议优先评估。",
                       r"优先评估\1相关表现。", value)
        value = re.sub(r"^需优先评估：([^，。]+)相关表现需优先复核，建议立即由接诊医生现场复核并按复核结果处置。",
                       r"由接诊医师立即评估\1相关表现并处置。", value)
        value = value.replace("需优先评估：生命体征异常需优先复测并结合症状评估，建议优先评估。",
                              "优先复测生命体征，结合症状评估。")
        value = value.replace("需优先评估：生命体征异常需优先复测并结合症状评估，建议立即由接诊医生现场复核并按复核结果处置。",
                              "立即复测生命体征，由接诊医师结合症状现场评估并处置。")
        return value.replace("原文依据：", "病历记载").replace("相关患者原文：", "病历另记：")
    if section == 5:
        return "补充评估" if value == "待核实：" else value.replace("（已明确）", "")
    if section == 6:
        return (re.sub(r"^(?:本病证|本病分型|同病相关证型)教材原文：", "教材参考：", value)
                .replace("，该项未见于上述原文", ""))
    if section == 8:
        if value == DOSE_HOLD:
            return "—"
        if value == "处方前请核实以下事项：当前用药（明确有/无及药物清单）。":
            return "开方前核实当前用药情况。"
        return GUIDE.sub("", value)
    if section == 11 and (value == "本例未列此项。" or FOOD_NOTE.fullmatch(value)):
        return None
    return value


def transform(document, copy):
    body = document.find(W + "body")
    local_edits = {(r["case"], r["section"], r["before"]): r["after"] for r in copy["paragraph_edits"]}
    notices = copy["dispensing_notices"]
    herbs_table = None
    applied_notices = set()
    counts = Counter()
    case, section = None, None
    for block in list(body):
        if block.tag == W + "sectPr":
            continue
        style = block.find(W + "pPr/" + W + "pStyle")
        level = style.get(W + "val") if style is not None else None
        if level == "Heading1":
            case = text(block).split("　")[1]
            section = None
            herbs_table = None
        elif level == "Heading2":
            section = {"一": INPUT, "二": "output", "三": "form"}[text(block)[0]]
            if section == "output":
                write_text(block, "二、诊疗结果")
        elif level == "Heading3":
            section = int(text(block).split(".", 1)[0])
        if case is None:
            if text(block).endswith("离线复核稿"):
                write_text(block, TITLE)
            elif text(block).startswith("依据2026年11月27日平台实测结果逐例复核。"):
                body.remove(block)
            continue
        if section == "form":
            body.remove(block)
            continue
        if not isinstance(section, int):
            continue
        if section == 8 and product_rows([block], ["药名", "剂量"]):
            herbs_table = block
        for para in list(block.iter(W + "p")):
            old = text(para)
            if not old:
                continue
            lookup = (case, section, old)
            if lookup in local_edits:
                new = local_edits.pop(lookup)
            elif section == 8 and old == DISPENSING:
                require(case in notices and case not in applied_notices and herbs_table is not None, f"{case} 调配限制错位")
                herbs_table.addprevious(para)
                props = para.find(W + "pPr")
                if props is None:
                    props = etree.Element(W + "pPr")
                    para.insert(0, props)
                etree.SubElement(props, W + "keepNext")
                new = notices[case]
                applied_notices.add(case)
            elif section == 8 and old in CAUTION_ONLY:
                row = para.getparent().getparent()
                require(row.tag == W + "tr" and [text(c) for c in row.findall(W + "tc")] == ["慎用与不适用", old],
                        f"{case} 风险栏另有内容")
                row.getparent().remove(row)
                continue
            elif section == 8 and old == "大黄（出血倾向/抗凝状态慎用） 竹叶的药味身份须由医生核对。 粳米的剂量须由医生确认。":
                new = "大黄（出血倾向/抗凝状态慎用）。"
            else:
                new = display_copy(section, old)
            if new == old:
                continue
            if old == DOSE_HOLD:
                counts["held_doses"] += 1
            if FOOD_NOTE.fullmatch(old):
                counts["food_cards"] += 1
            if new is None:
                require(para.getparent() is body, f"{case} 不能移除含其他内容的表格段落")
                body.remove(para)
            else:
                write_text(para, new)
    require(not local_edits and applied_notices == set(notices), "本批次排版文字未完全匹配")
    require(counts == {"held_doses": 4, "food_cards": 9}, f"待核药量或食疗卡数量不符 {counts}")


def xml_bytes(root):
    return etree.tostring(root, encoding="UTF-8", xml_declaration=True, standalone=True)


def build(source, target):
    copy = json.loads(EDITION.read_text(encoding="utf-8"))
    require(hashlib.sha256(source.read_bytes()).hexdigest() == copy["source_sha256"], "版本与本批次编辑记录不一致")
    require(source.resolve() != target.resolve(), "须另存成稿")
    with ZipFile(source) as original:
        doc = etree.fromstring(original.read("word/document.xml"))
        transform(doc, copy)
        parts = {"word/document.xml": xml_bytes(doc)}
        for name in original.namelist():
            if re.fullmatch(r"word/header\d+\.xml", name):
                header = etree.fromstring(original.read(name))
                for p in header.iter(W + "p"):
                    if text(p).endswith("离线复核稿"):
                        write_text(p, "中医辅助诊疗系统 · 标准模拟病例诊疗报告")
                parts[name] = xml_bytes(header)
        props = etree.fromstring(original.read("docProps/core.xml"))
        props.find("{http://purl.org/dc/elements/1.1/}title").text = TITLE
        props.find("{http://purl.org/dc/terms/}modified").text = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        parts["docProps/core.xml"] = xml_bytes(props)
        with TemporaryDirectory(dir=target.parent) as work:
            draft = Path(work) / target.name
            with ZipFile(draft, "x") as final:
                for info in original.infolist():
                    final.writestr(info, parts[info.filename] if info.filename in parts else original.read(info))
            check_word(source, draft, copy)
            draft.chmod(0o600)
            os.link(draft, target)


def check_word(source, target, copy):
    before = read_sections(source, CASES)
    after = read_sections(target, CASES, with_review_form=False)
    editorial = re.compile(r"离线复核稿|订正|原候选|核对表|复核建议追问|原逐味审方|原列用量|待药师核定|待核项目|评审栏|病历回包|原安全门控")
    for case in CASES:
        old, new = before[case], after[case]
        require(canonical(old[INPUT]) == canonical(new[INPUT]) and text(new["heading"][0]) == text(old["heading"][0]),
                f"{case} 输入或编号有变化")
        for n in range(1, 15):
            require(text(old[n][0]) == text(new[n][0]) and any(text(block).strip() for block in new[n][1:]),
                    f"{case} 第{n}栏缺失")
            require(not editorial.search(clinical_text(new[n])), f"{case} 第{n}栏仍有编辑说明")
        herbs = product_rows(old[8], ["药名", "剂量"])
        for row in herbs:
            if row[1] == DOSE_HOLD:
                row[1] = "—"
        require(product_rows(new[8], ["药名", "剂量"]) == herbs, f"{case} 药表有变化")
        require(canonical(new[9]) == canonical(old[9]) or case == "D008", f"{case} 随症加减有变化")
        src_meds, dst_meds = (product_rows(doc[10], ["药名", "针对的问题"]) for doc in (old, new))
        require([r[:2] for r in src_meds] == [r[:2] for r in dst_meds], f"{case} 药品品规或适应证有变化")
        for src, dst in zip(src_meds, dst_meds):
            require(src[2].partition("说明书注意事项：")[2] == dst[2].partition("说明书注意事项：")[2],
                    f"{case} 说明书注意事项有变化")
        if case in copy["dispensing_notices"]:
            note = copy["dispensing_notices"][case]
            require(clinical_text(new[8]).count(note) == 1 and clinical_text(new[8]).index(note) <
                    clinical_text(new[8]).index("药名 ｜ 剂量"), f"{case} 调配限制缺失")
        if "红旗解除前不可采纳" in clinical_text(old[2]) + clinical_text(old[8]):
            require("红旗解除前不可采纳" in clinical_text(new[2]) + clinical_text(new[8]), f"{case} 红旗限制缺失")
        require(all(canonical(old[n]) == canonical(new[n]) for n in (12, 14)), f"{case} 调护、随访或紧急处置有变化")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reviewed_docx", type=Path)
    parser.add_argument("output_docx", type=Path)
    args = parser.parse_args()
    build(args.reviewed_docx, args.output_docx)
