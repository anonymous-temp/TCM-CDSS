"""Check an offline review against the archived responses, both Word versions and the PDF."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import unicodedata
from zipfile import ZipFile

from lxml import etree
from openpyxl import load_workbook

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
INPUT, REVIEW = "input", "review"
STATUSES = {"整方撤回", "整方待药师核定", "留作医师复核候选", "原红旗阻断"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def text(node):
    if node.tag == W + "tbl":
        return "\n".join(" ｜ ".join(text(cell) for cell in row.findall(W + "tc"))
                         for row in node.findall(W + "tr"))
    if node.tag == W + "tc":
        return "\n".join(text(p) for p in node.findall(W + "p"))
    if node.tag != W + "p":
        return ""
    replacements = {W + "br": "\n", W + "tab": "  "}
    return "".join(child.text or "" if child.tag == W + "t" else replacements.get(child.tag, "")
                   for child in node.iter())


def clinical_text(section):
    return "\n".join(line for block in section if (line := text(block)).strip())


def canonical(section):
    return [etree.tostring(n, method="c14n") for n in section]


def read_sections(path, keys, *, with_review_form=True):
    with ZipFile(path) as archive:
        require(archive.testzip() is None, f"{path} 文件损坏")
        document = etree.fromstring(archive.read("word/document.xml"),
                                    parser=etree.XMLParser(resolve_entities=False, no_network=True))
    cases = {}
    case = None
    for block in document.find(W + "body"):
        if not with_review_form and block.tag == W + "sectPr":
            continue
        style = block.find(W + "pPr/" + W + "pStyle")
        level = style.get(W + "val") if style is not None else None
        if level == "Heading1":
            require(len(cases) < len(keys), f"{path} 病例多于回包")
            case = {}
            cases[keys[len(cases)]] = case
            section = "heading"
        elif level == "Heading2":
            section = {"一": INPUT, "二": "output", "三": REVIEW}[text(block)[0]]
        elif level == "Heading3":
            section = int(text(block).split(".", 1)[0])
        if case is not None:
            case.setdefault(section, []).append(block)
    complete = ["heading", INPUT, "output", *range(1, 15)]
    if with_review_form:
        complete.append(REVIEW)
    require(list(cases) == keys and all(list(case) == complete for case in cases.values()),
            f"{path} 病例或栏目不完整、乱序")
    return cases


def sheet_rows(book, title):
    rows = iter(book[title].values)
    next(rows)
    return rows


def indexed(book, title, key):
    result = {}
    for row in sheet_rows(book, title):
        index = key(row)
        require(index not in result, f"{title} 重复记录 {index}")
        result[index] = row
    return result


def product_rows(section, expected_header):
    result = []
    for block in section:
        rows = [[text(cell) for cell in row.findall(W + "tc")] for row in block.findall(W + "tr")]
        if rows and rows[0][:len(expected_header)] == expected_header:
            result.extend(rows[1:])
    return result


def compact(value):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", value))


def verify(raw, original, reviewed, workbook, pdf, draft=None):
    files = sorted(raw.glob("d[0-9][0-9][0-9].r1.json"))
    keys = [p.name.split(".")[0] for p in files]
    require(keys, "回包目录为空")
    before = read_sections(original, keys)
    after = read_sections(reviewed, keys)
    projected = read_sections(draft, keys) if draft else None
    book = load_workbook(workbook, read_only=True, data_only=True)
    provenance = dict(sheet_rows(book, "阅览说明"))
    for label, path in [("原Word", original), ("复核Word", reviewed), ("复核PDF", pdf)]:
        require(provenance.get(f"{label} SHA-256") == hashlib.sha256(path.read_bytes()).hexdigest(),
                f"{label} 与核对表标记的文件不同")
    case_id = lambda r: r[0].lower()
    section_id = lambda r: (case_id(r), int(r[1].split()[0]))
    conclusions = indexed(book, "逐例结论", case_id)
    inputs = indexed(book, "原始病例输入", case_id)
    trace = indexed(book, "批次追溯", case_id)
    comparisons = indexed(book, "逐栏原文对照", section_id)
    corrections = indexed(book, "订正索引", section_id)
    book.close()
    require(all(set(item) == set(keys) for item in (inputs, conclusions, trace)), "核对表病例集合不同")
    require(set(comparisons) == {(k, n) for k in keys for n in range(1, 15)}, "核对表缺少原文对照")
    all_pages = subprocess.check_output(["pdftotext", "-layout", str(pdf), "-"], text=True)
    pages = all_pages.rstrip("\f").split("\f")
    require(all(compact(page) for page in pages) and "\ufffd" not in all_pages, "PDF 空页或文字损坏")
    split = re.split(r"病例[一二三四五六七八九十百\d]+(D\d{3})", compact(all_pages))
    require([v.lower() for v in split[1::2]] == keys, "PDF 病例顺序不符")
    pdf_cases = dict(zip(keys, split[2::2]))
    changed = set()
    decisions = {}
    red_flags = []
    pending = []
    for path, key in zip(files, keys):
        data = path.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        case = json.loads(data)
        require(case["key"] == key and trace[key][4] == digest, f"{key} 回包或摘要不符")
        require(case["input"] == json.loads(inputs[key][-1]), f"{key} 原始病历不符")
        chief = case["input"]["chiefComplaint"]
        old, new = before[key], after[key]
        require(chief in text(old["heading"][0]) and chief in text(new["heading"][0]) and
                key.upper() in text(new["heading"][0]), f"{key} Word 病历错位")
        require(all(canonical(old[s]) == canonical(new[s]) for s in (INPUT, REVIEW)), f"{key} 输入或评审栏被修改")
        require(compact(chief) in pdf_cases[key] and key.upper() in compact(pages[conclusions[key][9] - 1]),
                f"{key} PDF 病历或页码不符")
        for n in range(1, 15):
            texts = (clinical_text(old[n]), clinical_text(new[n]))
            require(comparisons[key, n][3:5] == texts, f"{key} 第 {n} 栏与核对表不符")
            require(comparisons[key, n][1].split(" ", 1)[1] == text(new[n][0]).split(". ", 1)[1],
                    f"{key} 第 {n} 栏标题与复核稿不符")
            require(compact(text(new[n][0])) in pdf_cases[key], f"{key} PDF 缺第 {n} 栏")
            edited = texts[0] != texts[1]
            require((comparisons[key, n][2] == "有订正") == edited, f"{key} 第 {n} 栏订正标记不符")
            if edited:
                changed.add((key, n))
        prescription = case["prescribe"]["structured"]["formula"]
        disposition = conclusions[key][6]
        require(disposition in STATUSES, f"{key} 未识别的处方状态 {disposition}")
        withdrawn = disposition == "整方撤回"
        herbs = product_rows(new[8], ["药名", "剂量"])
        if withdrawn:
            require(not herbs and not product_rows(new[9], ["本例表现", "加减"]) and
                    not re.search(r"服完[一二三四五六七八九十\d]+剂", clinical_text(new[14])),
                    f"{key} 已撤方仍有可执行的处方、加减或按剂数随访")
        else:
            for candidate in prescription.get("candidates", []):
                for herb in candidate.get("herbs", []):
                    if herb.get("verificationTier") in ("identity_pending", "unverified_dose"):
                        matched = [r[1] for r in herbs if r[0] == herb["name"]]
                        require(matched == ["暂不列量（待药师核定）"], f"{key} {herb['name']} 待核药量")
                        pending.append((key, herb["name"]))
        safety = case["redFlags"]["body"]
        if disposition == "原红旗阻断":
            require(safety["safetyGate"]["status"] == "red_flag" and herbs, f"{key} 红旗阻断或候选缺失")
        if safety["safetyGate"]["status"] == "red_flag":
            red_flags.append(key)
            require(safety["prescriptionPermission"]["formalAdoption"] == "blocked" and
                    all(flag in clinical_text(new[2]) for flag in safety["safetyGate"]["redFlags"]) and
                    "红旗解除前不可采纳" in pdf_cases[key], f"{key} 红旗或采纳限制丢失")
        medicines = prescription.get("patentAndWestern", [])
        visible = {r[0] for r in product_rows(new[10], ["药名", "针对的问题"])}
        expected = {"　".join(filter(None, (m["name"], m.get("specification")))): m for m in medicines}
        require(len(expected) == len(medicines) and visible <= expected.keys(), f"{key} 药品或规格不符")
        omitted = [m["evidenceFingerprint"] for label, m in expected.items() if label not in visible]
        decision = {"sha256": digest, "withdrawn": withdrawn, "withdrawnMedicines": omitted}
        if withdrawn:
            decision["precautions"] = [text(block) for block in new[13][1:] if text(block).strip()]
            decision["followup"] = [[text(cell) for cell in row.findall(W + "tc")]
                                    for block in new[14] for row in block.findall(W + "tr")]
            require(decision["precautions"] and len(decision["followup"]) == 4 and
                    all(len(row) == 2 and all(row) for row in decision["followup"]),
                    f"{key} 撤方后须有已核对的注意事项及随访安排")
        decisions[key] = decision
        if projected is not None:
            projected_case = projected[key]
            for section in (INPUT, REVIEW):
                require(clinical_text(projected_case[section]) == clinical_text(new[section]),
                        f"{key} 规则重放改变了病历或评审栏")
            projected_herbs = product_rows(projected_case[8], ["药名", "剂量"])
            require([(r[0], r[1]) for r in herbs] == [(r[0], r[1]) for r in projected_herbs],
                    f"{key} 规则重放的药味、药量或待核状态有差异")
            require(visible == {r[0] for r in product_rows(projected_case[10], ["药名", "针对的问题"])},
                    f"{key} 规则重放遗漏或恢复了制剂")
            if withdrawn:
                require(not product_rows(projected_case[9], ["本例表现", "加减"]) and
                        all(clinical_text(projected_case[n]) == clinical_text(new[n]) for n in (13, 14)),
                        f"{key} 规则重放改变了撤方后的注意事项或随访")
            if safety["safetyGate"]["status"] == "red_flag":
                require("红旗解除前不可采纳" in clinical_text(projected_case[8]), f"{key} 规则重放遗漏采纳限制")
    require(set(corrections) == changed, "订正索引与逐栏对照不符")
    print(f"{len(keys)} 例，{len(comparisons)} 栏，{len({k for k, _ in changed})} 例有订正，共 {len(changed)} 栏。"
          f"整方撤回 {sum(d['withdrawn'] for d in decisions.values())} 例，红旗 {len(red_flags)} 例，"
          f"待核药味 {len(pending)} 项，PDF {len(pages)} 页。")
    return decisions


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ["archive", "original_docx", "reviewed_docx", "workbook", "pdf"]:
        parser.add_argument(argument, type=Path)
    parser.add_argument("--export-decisions", type=Path, help="另存与每份回包的 SHA-256 绑定的已核对撤回决定")
    parser.add_argument("--draft", type=Path, help="同时比对带入复核决定后重生成的待复核稿")
    args = parser.parse_args()
    decisions = verify(args.archive, args.original_docx, args.reviewed_docx, args.workbook, args.pdf, args.draft)
    if args.export_decisions:
        with args.export_decisions.open("x", encoding="utf-8") as target:
            json.dump(decisions, target, ensure_ascii=False, indent=2)
            target.write("\n")
