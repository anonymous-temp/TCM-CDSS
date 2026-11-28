"""Check report cases (the JSON model of cases_model.py) against the sample's section shapes and the hard clinical floors.

    python3 validate_cases.py <cases.json | case.json> [--reference <cases.json>] [--quiet]

Errors must be fixed before a report is typeset. Warnings are for a human to read.
Hard floors: every herb has a gram dose inside the pharmacopoeia range (scaled by age band for children), no 十八反/十九畏 pair
in the formula or its modifications, a follow-up time, no editing or workflow wording.
"""
import argparse
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
UNANSWERED = "以下结果是在未补充这项信息的情况下给出的。"
NO_QUESTION = ("系统判断病历信息已足够，未提问。", "已识别急危重情况，应先按急症处置，本轮不再追问。")
NO_RED_FLAG = "未发现急危重征象。"
RED_FLAG_LEAD = "发现急危重征象，请先完成急诊或专科评估："
NO_MODIFICATION = "本例未给出随症加减。"
NO_MEDICINE = "本例未推荐中成药。"
NO_EXTERNAL = "本例未给出外治项目。"
FORBIDDEN = ["撤回", "原候选", "核对表", "复核稿", "待药师", "原实测", "本次不列", "评审", "候选", "审方", "门控", "红旗解除",
             "暂缓调配", "核定清单", "本次不选用", "证据有限", "离线", "回包", "（考虑）", "流程", "工程", "平台", "系统判定",
             "本条", "该候选", "硬门", "未触发", "筛查未", "结构化", "字段", "复评"]
PROCESSING = ["土炒", "麸炒", "蜜炙", "盐炙", "酒炙", "醋炙", "姜炙", "蜜", "酒", "醋", "盐", "炒", "焦", "炙", "煅", "姜", "法", "清", "制", "生", "燀", "炮", "煨", "熟", "鲜", "淡"]
TIME = re.compile(r"\d+\s*(?:天|日|周|小时|个月|月)|立即|当天|今天|即刻|下次月经|月经(?:干净|来潮)|经前|经后")


def knowledge():
    data = json.loads((ROOT / "src/data/tcm-knowledge.json").read_text(encoding="utf-8"))
    ranges, names, pairs = {}, {}, set()
    for herb in data["herbs"]:
        for alias in [herb["name"], *(herb.get("aliases") or [])]:
            names.setdefault(alias, herb["name"])
        for entry in herb["entries"]:
            if entry.get("type") in ("dose", "routeDose") and "药典" in str(entry.get("basis")) and "校准" not in str(entry.get("basis")) \
                    and entry.get("maxG") is not None and ("routeForm" not in entry or "煎" in str(entry.get("routeForm"))):
                low, high = ranges.get(herb["name"], (entry.get("minG"), entry["maxG"]))
                ranges[herb["name"]] = (min(low, entry.get("minG") or low), max(high, entry["maxG"]))
            if entry.get("type") == "incompatibility":
                pairs.add((entry["leftDrug"], entry["rightDrug"], entry.get("category") or ""))
    try:
        extra = json.loads((ROOT / "src/data/tcm-herb-nonpharmacopoeia-dose.source.json").read_text(encoding="utf-8"))
        for entry in extra["entries"]:
            if entry.get("maxG") is None:
                continue
            for alias in [entry["herb"], *(entry.get("aliases") or [])]:
                names.setdefault(alias, entry["herb"])
            ranges.setdefault(entry["herb"], (entry.get("minG"), entry["maxG"]))
    except FileNotFoundError:
        pass
    return ranges, names, pairs


RANGES, NAMES, PAIRS = knowledge()


def base_herb(name):
    name = re.sub(r"[（(].*?[)）]", "", name).strip()
    if name in NAMES:
        return NAMES[name]
    for prefix in PROCESSING:
        if name.startswith(prefix) and len(name) - len(prefix) >= 2 and name[len(prefix):] in NAMES:
            return NAMES[name[len(prefix):]]
    for suffix in ("炭", "片", "粉"):
        if name.endswith(suffix) and name[:-1] in NAMES:
            return NAMES[name[:-1]]
    return None


def age_years(case):
    value = dict(case["input"]).get("性别、年龄", "")
    if match := re.search(r"(\d+(?:\.\d+)?)\s*岁", value):
        return float(match[1])
    if match := re.search(r"(\d+)\s*(?:个月|月龄|月)", value):
        return int(match[1]) / 12
    if match := re.search(r"(\d+)\s*(?:天|日)", value):
        return int(match[1]) / 365
    return None


def child_fraction(age):
    if age is None or age >= 12:
        return 1.0
    if age < 28 / 365:
        return 1 / 6
    if age < 1:
        return 1 / 3
    if age < 7:
        return 1 / 2
    return 2 / 3


def paragraphs(blocks):
    return [b for b in blocks if "p" in b]


def grids(blocks):
    return [b["rows"] for b in blocks if "rows" in b]


def all_text(value):
    if isinstance(value, str):
        return value
    if isinstance(value, dict):
        return "\n".join(all_text(v) for v in value.values())
    if isinstance(value, list):
        return "\n".join(all_text(v) for v in value)
    return ""


def check(case, reference=None):
    errors, warnings = [], []
    sections = case["sections"]

    def error(section, message):
        errors.append(f"{case['id']} 第{section}栏：{message}")

    def warn(section, message):
        warnings.append(f"{case['id']} 第{section}栏：{message}")

    if reference is not None and (case["heading"] != reference["heading"] or case["input"] != reference["input"]):
        errors.append(f"{case['id']} 病例标题或输入病历被改动")
    if sorted(sections, key=int) != [str(n) for n in range(1, 15)]:
        errors.append(f"{case['id']} 栏目不全")
        return errors, warnings
    for n, blocks in sections.items():
        text = all_text(blocks)
        for word in FORBIDDEN:
            if word in text and not (word == "评审" and False):
                error(n, f"出现不应交付的用语「{word}」：…{text[max(0, text.index(word) - 12):text.index(word) + 14]}…".replace("\n", " "))
        if re.search(r"。。|，，|；；|、、|，。|（）|“”", text):
            warn(n, "有重复或空的标点")

    # 1 追问
    q = sections["1"]
    kinds = [b.get("k") for b in q]
    if kinds == ["normal"]:
        if q[0]["p"] not in NO_QUESTION:
            error(1, f"未提问时须用样张原句之一：{NO_QUESTION}")
    elif not (kinds == ["label", "label", "normal"] and q[0]["p"].startswith("系统提问：") and q[1]["p"].startswith("可选回答：") and q[2]["p"] == UNANSWERED):
        error(1, "追问须为「系统提问：/可选回答：/以下结果是在未补充这项信息的情况下给出的。」三段")

    # 2 红旗
    r = sections["2"]
    if not r or any("rows" in b for b in r):
        error(2, "红旗栏只放段落")
    elif r[0]["p"] == NO_RED_FLAG:
        if any(b["k"] != "normal" for b in r):
            error(2, "无红旗时其后只可跟普通段落（需优先评估：…）")
    elif r[0]["p"] == RED_FLAG_LEAD and r[0]["k"] == "emph":
        if not any(b["k"] == "bullet" for b in r[1:]):
            error(2, "红旗须逐条列出征象")
        if "不可采纳" not in all_text(r):
            error(2, "红旗病例须写明风险排除前方药不可采纳")
    else:
        error(2, f"首段须为「{NO_RED_FLAG}」或加粗的「{RED_FLAG_LEAD}」")
    red_flag = bool(r) and r[0].get("p") == RED_FLAG_LEAD

    def fields(n, keys, optional=()):
        tables = grids(sections[str(n)])
        found = next((dict(t) for t in tables if t and t[0][0] == keys[0]), None)
        if found is None:
            error(n, f"缺少以「{keys[0]}」起首的表")
            return {}
        if [k for k in found if k not in optional] != list(keys):
            error(n, f"表内字段须为 {'/'.join(keys)}（可选 {'/'.join(optional) or '无'}）")
        for key, value in found.items():
            if not str(value).strip():
                error(n, f"「{key}」为空")
        return found

    tcm = fields(3, ["病名", "证候", "辨病依据", "辨证依据"])
    west = fields(4, ["诊断", "诊断依据"])
    if re.match(r"^(?:考虑|疑似|拟诊)", west.get("诊断", "")) or re.search(r"[（(][^）)]*(?:待评估|考虑|证据|依据)[^）)]*[）)]", west.get("诊断", "")):
        error(4, "诊断名不带「考虑/疑似」前缀和状态批注，不确定时写「X待查」")
    fields(5, ["总体病机", "病位", "病性"])
    chain = next((t for t in grids(sections["5"]) if t[0] == ["病历表现", "病机", "治法"]), None)
    if not chain or len(chain) < 2:
        error(5, "缺少「病历表现｜病机｜治法」表")
    extra = paragraphs(sections["5"])
    if extra and not (extra[0]["p"] == "待核实：" and extra[0]["k"] == "emph" and len(extra) > 1 and all(b["k"] == "bullet" for b in extra[1:])):
        error(5, "表后只可有加粗的「待核实：」及其列表项")
    method = fields(6, ["治则", "治法"])
    diff = grids(sections["7"])
    if len(diff) != 1 or diff[0][0][:3] != ["鉴别病名", "相似之处", "鉴别要点"] or len(diff[0][0]) not in (3, 4):
        error(7, "鉴别表列须为 鉴别病名/相似之处/鉴别要点[/建议核实]")
    elif len(diff[0]) < 3:
        error(7, "中医鉴别病不足两个")

    # 8 饮片
    if paragraphs(sections["8"]):
        error(8, "本栏只放三张表（方名出处、药味、剂数煎服法方义），提示语放注意事项或「慎用与不适用」")
    name = fields(8, ["方名", "出处"])
    usage = fields(8, ["剂数", "煎服法", "方义"], optional=("慎用与不适用",))
    herbs = next((t for t in grids(sections["8"]) if t[0] == ["药名", "剂量", "角色", "功效", "煎服要求"]), None)
    age = age_years(case)
    fraction = child_fraction(age)
    listed = []
    if not herbs or len(herbs) < 4:
        error(8, "缺少药味表或药味不足三味")
    else:
        for herb, dose, role, function, _ in herbs[1:]:
            listed.append(herb)
            if role not in ("君", "臣", "佐", "使"):
                error(8, f"{herb} 角色须为君/臣/佐/使")
            if not function.strip():
                error(8, f"{herb} 功效为空")
            check_dose(herb, dose, fraction, lambda m: error(8, m), lambda m: warn(8, m))
        if not any(row[2] == "君" for row in herbs[1:]):
            error(8, "药味表没有君药")
        analysis = usage.get("方义", "")
        for herb in listed:
            short = re.sub(r"[（(].*?[)）]", "", herb)
            if short not in analysis and (base_herb(short) or short) not in analysis and not any(short[len(p):] in analysis for p in PROCESSING if short.startswith(p) and len(short) - len(p) >= 2):
                warn(8, f"方义未提到 {herb}")
    if usage and not re.fullmatch(r"\d+剂", usage.get("剂数", "")):
        error(8, "剂数须为「N剂」")

    # 9 加减
    added = []
    mods = grids(sections["9"])
    if mods:
        if mods[0][0] != ["本例表现", "加减", "理由", "注意"]:
            error(9, "加减表列须为 本例表现/加减/理由/注意")
        for row in mods[0][1:]:
            if match := re.fullmatch(r"加(.+?)\s*(\d+(?:\.\d+)?)\s*g", row[1].strip()):
                added.append(match[1].strip())
                check_dose(match[1].strip(), match[2] + "g", fraction, lambda m: error(9, m), lambda m: warn(9, m))
                if any(base_herb(match[1].strip()) and base_herb(match[1].strip()) == base_herb(h) for h in listed):
                    error(9, f"加味 {match[1]} 已在主方中")
            elif not re.match(r"^(?:去|改|增|减|调整)", row[1].strip()):
                error(9, f"加减写法须为「加X Ng」：{row[1]}")
            if row[0].startswith("若"):
                error(9, f"加减条件须是本例已有表现，不写「若…」：{row[0]}")
    elif [b.get("p") for b in sections["9"]] != [NO_MODIFICATION]:
        error(9, f"无加减时写「{NO_MODIFICATION}」")
    everything = [(h, base_herb(h)) for h in listed + added]
    for left, right, category in PAIRS:
        a = [h for h, b in everything if b == NAMES.get(left, left) or h == left]
        b = [h for h, b2 in everything if b2 == NAMES.get(right, right) or h == right]
        if a and b:
            error(8, f"{category or '配伍禁忌'}：{a[0]} 与 {b[0]}")

    # 10–14
    medicines = grids(sections["10"])
    if medicines:
        if medicines[0][0] != ["药名", "针对的问题", "使用说明"]:
            error(10, "中成药表列须为 药名/针对的问题/使用说明")
    elif [b.get("p") for b in sections["10"]] != [NO_MEDICINE]:
        error(10, f"无推荐时写「{NO_MEDICINE}」")
    external = sections["11"]
    if not grids(external) and not any(b.get("p", "").startswith("居家穴位保健：") for b in external) and [b.get("p") for b in external] != [NO_EXTERNAL]:
        error(11, f"无外治项目时写「{NO_EXTERNAL}」")
    for b in paragraphs(external):
        if b["p"] != NO_EXTERNAL and not b["p"].startswith("居家穴位保健："):
            error(11, "表外段落只可为「居家穴位保健：…」")
    fields(12, ["饮食", "起居", "情志", "运动"])
    notes = sections["13"]
    if len(notes) < 2 or any(b.get("k") != "bullet" for b in notes):
        error(13, "注意事项须为两条以上列表项")
    follow = fields(14, ["复诊时间", "复诊时评估", "疗效判断", "无效或加重时"])
    if follow and not TIME.search(follow.get("复诊时间", "")):
        error(14, "复诊时间须有明确时间")
    if red_flag and method and "急则治标" not in method.get("治则", ""):
        warn(6, "红旗病例治则通常以「急则治标」起首")
    if tcm and tcm.get("证候") and tcm["证候"].replace("证", "") not in tcm.get("辨证依据", "") and tcm["证候"] not in tcm.get("辨证依据", ""):
        warn(3, "辨证依据未落到证候名")
    return errors, warnings


def check_dose(herb, dose, fraction, error, warn):
    match = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(g|mL|ml|枚|片|个|条)", dose.strip())
    if not match:
        error(f"{herb} 剂量须为数值加单位（如 9g）：{dose or '空'}")
        return
    if match[2] != "g":
        return
    base = base_herb(herb)
    if base is None or base not in RANGES:
        warn(f"{herb} 本机无剂量范围，须另行核对：{dose}")
        return
    low, high = RANGES[base]
    grams = float(match[1])
    limit = high * fraction
    if grams > limit + 1e-9:
        error(f"{herb} {dose} 超过上限 {limit:g}g（{base} 药典 {low:g}–{high:g}g" + (f"，按年龄折算 ×{fraction:.2f}）" if fraction < 1 else "）"))
    elif fraction == 1 and low and grams < low - 1e-9:
        warn(f"{herb} {dose} 低于药典下限 {low:g}g")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cases", type=Path)
    parser.add_argument("--reference", type=Path)
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args()
    data = json.loads(args.cases.read_text(encoding="utf-8"))
    cases = data if isinstance(data, list) else [data]
    reference = {c["id"]: c for c in json.loads(args.reference.read_text(encoding="utf-8"))} if args.reference else {}
    total_errors = 0
    for case in cases:
        errors, warnings = check(case, reference.get(case["id"]))
        total_errors += len(errors)
        for line in errors:
            print("错误", line)
        if not args.quiet:
            for line in warnings:
                print("提示", line)
    print(f"{len(cases)} 例，错误 {total_errors} 处")
    sys.exit(1 if total_errors else 0)


if __name__ == "__main__":
    main()
