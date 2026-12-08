#!/usr/bin/env python3
"""Build the governed formula catalog (T8), herb identity catalog (T9), and table manifest.

The builder deliberately separates source-backed runtime-eligible records from unresolved
high-frequency candidates. It never promotes a same-name workbook row into a governed formula.
"""

from __future__ import annotations

import csv
import hashlib
import json
import os
import re
from functools import lru_cache
import unicodedata
from collections import defaultdict
from pathlib import Path
from typing import Any


PROJECT_ROOT = Path(__file__).resolve().parents[1]
DATA_ROOT = PROJECT_ROOT / "src/data"
HERB_MAPPING_SOURCE_REF = "药学基础数据/重点整理数据表/中药饮片标准名别名炮制品映射表.csv"
HERB_MAPPING_SOURCE = Path(os.environ.get(
    "TCM_HERB_MAPPING_SOURCE",
    PROJECT_ROOT / HERB_MAPPING_SOURCE_REF,
))
FORMULA_SOURCE = DATA_ROOT / "tcm-formula-sources.json"
FORMULA_INDICATIONS = DATA_ROOT / "tcm-formula-indications.json"
VERIFIED_FORMULAS = DATA_ROOT / "tcm-verified-formula-supplements.json"
FORMULA_STANDARD_SOURCE = DATA_ROOT / "szjg-tcm-formula-standard.json"
HERB_IDENTITY_SUPPLEMENTS = DATA_ROOT / "tcm-herb-identity-supplements.json"
FORMULA_OUTPUT = DATA_ROOT / "tcm-formula-governed-catalog.json"
# 《方剂学》教材功用（scripts/build-formula-textbook-functions.py 生成）：给目录里功效为空的条目补 functions。
TEXTBOOK_FUNCTIONS = DATA_ROOT / "tcm-formula-textbook-functions.json"
# 常用层里教材与标准都未覆盖的方：逐首联网核对的功用（人工筛过来源与组成，见文件内 method）。
CURATED_FUNCTIONS = DATA_ROOT / "tcm-formula-curated-functions.source.json"
FORMULA_RETRIEVAL_CONCEPTS = DATA_ROOT / "tcm-formula-retrieval-concepts.json"
FORMULA_RETRIEVAL_CONCEPTS_SOURCE = DATA_ROOT / "tcm-formula-retrieval-concepts.source.json"
# 受治理症状词族表（症状→病位/病性轴），已被 tcm-syndrome-hypothesis / tcm-chief-complaint-anchor
# 消费；这里把它的 terms 复用为检索概念的同义词来源，见 build_retrieval_concepts。
SYMPTOM_AXIS_MAP = DATA_ROOT / "tcm-symptom-axis-map.source.json"
HIGH_FREQUENCY_SYNDROME_FORMULA_RELATIONS = DATA_ROOT / "tcm-high-frequency-syndrome-formula-relations.source.json"
# Regression floor for the curated T8 syndrome->formula relation table. Raising it is a deliberate
# coverage commitment; the build fails if the source drops below it or if any row stops being
# reachable through the same syndrome resolution the runtime retrieval uses.
HIGH_FREQUENCY_RELATION_FLOOR = 77
# Human-adjudicated formula->syndrome tags. Kept separate from the verified-formula supplement
# because that file only feeds verified_reference_catalog entries: routing adjudications through it
# would silently drop every classic-catalog and local-standard formula (101 of the first 241).
SYNDROME_TAG_ADJUDICATIONS = DATA_ROOT / "tcm-formula-syndrome-tag-adjudications.source.json"
CONTROLLED_TOXIC_POLICY = DATA_ROOT / "tcm-controlled-toxic-herb-policy.source.json"
# Same ratchet as the relation table: a tag decides whether a formula can be identity-locked and
# prescribed, so losing rows silently would remove formulas from the doctor's reach.
# 241 → 233：首批裁定里有 8 条打给了**根本不是方剂**的条目（喘促=症状、痿症/子痫=病名、
# 中湿论/岭南诸病/形证并治法=篇名），它们是 tcmoc 自动抽取把篇名当方名入库、进而混进待裁定清单的。
# 清除假方名后这 8 条成了孤儿，触发本校验——这正是它该拦下的东西。下调闸门是对**已核实的
# 数据缺陷**做的一次性修正，不是放松标准：真方剂的裁定一条没少。
SYNDROME_TAG_ADJUDICATION_FLOOR = 488  # 233(B1) + 255(B2)
# 按方裁定的药味身份。古方只写「芍药/贝母/紫苏/菖蒲」时，品种由**这一首方**的原书或标准注疏决定，
# 不能全局归一：同一个「芍药」在桂枝汤里是白芍、在排脓散里是赤芍，猜错等于开错方向相反的药。
# 因此这张表是 (方名, 原文药名) → 品种，而不是药名→药名。
INGREDIENT_IDENTITY_ADJUDICATIONS = DATA_ROOT / "tcm-formula-ingredient-identity-adjudications.source.json"
INGREDIENT_IDENTITY_ADJUDICATION_FLOOR = 245  # 76(B1) + 78(B2) + 18(B2-芍药 20260809) + 1(清燥救肺汤胡麻仁 20260929) + 64(ADJ-WEB-20260930-IDENTITY 裸药名联网回源) + 8(ADJ-R53-ALIAS-FORMULA 别名纠错与叠写残片后按方裁定)
# 同名异方变体表(ADJ-HOMONYM-20260725):历史并存的不同方两版并存为不同身份(加味逍遥散模式)。
HOMONYM_VARIANTS = DATA_ROOT / "tcm-formula-homonym-variants.source.json"
# 目录条目级校勘通道(ADJ-COLLATION-20260809):新增 / 组成重录 / 章节伪方删除。
# 三个来源层都是从外部语料编译的,此前没有「按古籍校勘结论逐条改一条」的入口——
# 同名异方通道要求基线在册,加不了全新条目(芪附汤),也删不掉错条目(章节题被压成的伪方)。
CATALOG_COLLATION = DATA_ROOT / "tcm-formula-catalog-collation.source.json"
# 方名与自身记录组成是否自洽的逐条裁定(ADJ-NAME-COMPOSITION-20260809)。
# 目录里存在名实不符的条目：理气化痰汤《惠直堂经验方》记的是 人参黄芪当归身白芍茯苓白术炙甘草
# ——纯补益组成，方名却指向理气化痰。这类小条目会在命名层以「完整包含」压过它所属的更大真方
# （实测：归脾汤类处方被命名为「理气化痰汤加减」，而归脾汤缺远志/龙眼肉共 2 味、
# 超过减味兜底层「最多缺 1 味」上限，正确方名结构上够不着）。
# 裁定为 mismatched 的条目在此取消身份资格；unknown 只作为人工复核待办，不改变行为。
NAME_COMPOSITION_ADJUDICATIONS = DATA_ROOT / "tcm-formula-name-composition-adjudications.source.json"
FORMULA_RETRIEVAL_INDEX_OUTPUT = DATA_ROOT / "tcm-formula-retrieval-index.json"
HERB_OUTPUT = DATA_ROOT / "tcm-herb-identity-catalog.json"
MANIFEST_OUTPUT = DATA_ROOT / "clinical-governance-table-manifest.json"
SOURCE_REGISTRY = DATA_ROOT / "clinical-governance-source-registry.json"
TCM_KNOWLEDGE = DATA_ROOT / "tcm-knowledge.json"
CLINICIAN_DOSE_POLICY = DATA_ROOT / "tcm-herb-dose-clinician-policy.source.json"


FORMULA_STANDARD_URL = "https://amr.sz.gov.cn/attachment/1/1620/1620360/9772233.pdf"
FORMULA_STANDARD_OVERRIDES: dict[str, dict[str, Any]] = {
    "桂枝汤": {
        "code": "0600110024", "source": "《伤寒论》",
        "ingredients": ["桂枝", "白芍", "炙甘草", "生姜", "大枣"],
        "functions": ["解肌发表", "调和营卫"],
        "indications": ["外感风寒表虚，见头痛发热、汗出恶风、鼻鸣干呕、苔白不渴、脉浮缓或浮弱"],
    },
    "银翘散": {
        "code": "0600120016", "source": "《温病条辨》",
        "ingredients": ["金银花", "连翘", "荆芥", "薄荷", "桔梗", "淡豆豉", "炒牛蒡子", "甘草", "淡竹叶"],
        "functions": ["辛凉解表", "清热解毒"],
        "indications": ["温病初起，见发热、微恶寒、头痛口渴、咳嗽咽痛、舌尖红、苔薄白或薄黄、脉浮数"],
    },
    "加味逍遥散": {
        "code": "0600320065", "source": "《审视瑶函》",
        "ingredients": ["柴胡", "当归", "白芍", "白术", "茯苓", "生姜", "薄荷", "炙甘草", "防风", "龙胆"],
        "functions": ["疏利玄府", "清肝解郁"],
        "indications": ["该标准条目主治暴盲；不得与丹栀逍遥散或其他同名加味方自动合并"],
    },
    "丹栀逍遥散": {
        "code": "0600320096", "source": "《内科摘要》",
        "ingredients": ["当归", "白芍", "茯苓", "白术", "柴胡", "牡丹皮", "栀子", "甘草"],
        "functions": ["养血健脾", "疏肝清热"],
        # 主治取《方剂学》教材原文（加味逍遥散，《内科摘要》）。原为占位句「肝脾血虚兼热相关表现…」：
        # M03 按患者表现召回候选方读的就是这一栏，占位句里没有任何表现，这首方因此进不了候选（2026-10-13）。
        "indications": ["肝郁血虚内热证。症见烦躁易怒，或自汗盗汗，或头痛目涩，或颊赤口干，或月经不调，少腹胀痛，或经期吐衄，舌红苔薄黄，脉弦虚数"],
    },
    "龙胆泻肝汤": {
        "code": "0600440022", "source": "《小儿药证直诀》",
        "ingredients": ["龙胆", "酒黄芩", "栀子", "泽泻", "川木通", "酒当归", "地黄", "柴胡", "盐车前子", "甘草"],
        "functions": ["清肝胆实火", "泻下焦湿热"],
        # 主治取《方剂学》教材原文；原只有两个证名，没有可供按表现召回的症状。
        "indications": [
            "肝胆实火上炎证。头痛目赤，胁痛，口苦，耳聋，耳肿，舌红苔黄，脉弦数有力",
            "肝经湿热下注证。阴肿，阴痒，筋痿，阴汗，小便淋浊，或妇女带下黄臭，舌红苔黄腻，脉弦数有力",
            # 原有一行保留：教材新版写「肝经湿热下注」，去掉它会丢掉「肝胆湿热下注」这个证候标签。
            "肝胆实火上炎证或肝胆湿热下注证",
        ],
    },
    "补中益气汤": {
        "code": "0600710033", "source": "《内外伤辨惑论》",
        "ingredients": ["黄芪", "炙甘草", "人参", "当归", "陈皮", "升麻", "柴胡", "白术"],
        "functions": ["补中益气", "升阳举陷"],
        # 主治取《方剂学》教材原文三条；原为占位句。
        "indications": [
            "脾胃气虚证。饮食减少，体倦肢软，少气懒言，面色萎黄，大便稀薄，脉虚软",
            "气虚下陷证。脱肛，子宫脱垂，久泻，久痢，崩漏等，伴气短乏力，舌淡，脉虚",
            "气虚发热证。身热自汗，渴喜热饮，气短乏力，舌淡，脉虚大无力",
        ],
    },
    "六味地黄丸": {
        "code": "0600740016", "source": "《小儿药证直诀》",
        "ingredients": ["熟地黄", "山萸肉", "山药", "牡丹皮", "茯苓", "泽泻"],
        "functions": ["滋阴补肾"],
        # 主治取《方剂学》教材原文；原为占位句。实测甲方腰痛·肾阴虚例的 M03 候选里没有本方，
        # 排在最前的是主治里逐字写着「腰膝酸软、口燥咽干、舌红少津、脉细数」的七味都气丸，六次都锁了它。
        # 第二条取《中药学》教材山茱萸条（「治肝肾阴虚，头晕目眩、腰酸耳鸣者，常与熟地黄、山药等配伍，如六味地黄丸」）：
        # 《方剂学》新版把证名写作「肾阴精不足证」，只留这一条会丢掉原有的「肝肾阴虚」证候标签与阴虚病性标签。
        "indications": [
            "肾阴精不足证。腰膝酸软，头晕目眩，视物昏花，耳鸣耳聋，盗汗，遗精，消渴，骨蒸潮热，手足心热，舌燥咽痛，牙齿动摇，足跟作痛，以及小儿囟门不合，舌红少苔，脉沉细数",
            "肝肾阴虚，头晕目眩、腰酸耳鸣",
        ],
    },
    "天麻钩藤饮": {
        "code": "0601320033", "source": "《杂病证治新义》",
        "ingredients": ["姜天麻", "钩藤", "煅石决明", "栀子", "黄芩片", "牛膝", "盐杜仲", "益母草", "桑寄生", "首乌藤", "朱茯神"],
        "functions": ["平肝熄风", "清热活血", "补益肝肾"],
        "indications": ["肝经有热、肝阳偏亢相关头痛头胀、耳鸣目眩等表现"],
    },
}

# 出处订正批次(2026-09-29,甲方 9.24/9.27 测评 2.6「方剂出处错误」):深圳标准表把这几首方的出处录成了别的书。
# 逐首联网核对(国家《古代经典名方目录》、中华医典/维基文库原文与《方剂学》第4版对照，引文逐字核过，
# 见 ~/runlogs/eval924/research/formula-web-verification.json)，只订正**已证实写错**的出处，
# 组成、功用、主治一概不动；出处仍有争议的（归脾汤、柴胡疏肝散、清胃散…）不在此列。
# 单独成表、在两处取用点最后合并：FORMULA_STANDARD_OVERRIDES 里同名条目可能整条覆盖（dict.update 不递归合并）。
FORMULA_STANDARD_SOURCE_CORRECTIONS: dict[str, dict[str, Any]] = {
    "龙胆泻肝汤": {"source": "《医方集解》"},
    "血府逐瘀汤": {"source": "《医林改错》"},
    "清营汤": {"source": "《温病条辨》"},
    "三子养亲汤": {"source": "《韩氏医通》"},
    "回阳救急汤": {"source": "《伤寒六书》"},
    # 2026-11-10 第四十一轮（r1054 回顾 n09）：深圳标准 SZJG/T 38.2 写《金匮要略》，原书是严用和《济生方》加味肾气丸
    #（本地古籍语料 077-严氏济生方.txt 第 2544 行「加味肾气丸 治肾虚腰重脚重，小便不利。附子（炮，二两）白茯苓…车前子（酒蒸）…川牛膝」）。
    "济生肾气丸": {"source": "《济生方》（原名加味肾气丸）"},
}

# OCR 拆字修复批次(2026-07-25):源表把双字药名拆成两条(如 炙甘+草→炙甘草),全部确定性合并修复
FORMULA_STANDARD_OVERRIDES.update({
    "再造散": {
        "ingredients": ["黄芪", "人参", "桂枝", "甘草", "炮附片", "细辛", "羌活", "防风", "川芎", "煨姜", "大枣"],
    },
    "参苓白术散": {
        "ingredients": ["莲子", "薏苡仁", "砂仁", "桔梗", "炙甘草", "炒白扁豆", "茯苓", "人参", "白术", "山药"],
    },
    "和营通气散": {
        "ingredients": ["当归", "丹参", "醋香附", "川芎", "醋延胡索", "麸炒青皮", "枳壳", "郁金", "姜半夏", "木香", "小茴香"],
    },
    "安老汤": {
        "ingredients": ["人参", "黄芪", "土白术", "酒当归", "熟地黄", "山萸肉", "阿胶珠", "芥穗炭", "醋香附", "木耳炭", "甘草"],
    },
    "定痛膏": {
        "ingredients": ["芙蓉叶", "紫金皮", "独活", "制南星", "白芷"],
    },
    "小柴胡汤": {
        "ingredients": ["柴胡", "黄芩片", "人参", "炙甘草", "法半夏", "生姜", "大枣"],
    },
    "左归丸": {
        "ingredients": ["熟地黄", "麸炒山药", "山萸肉", "枸杞子", "盐菟丝子", "酒川牛膝", "鹿胶珠", "龟胶珠"],
    },
    "归灵内托散": {
        "ingredients": ["川芎", "当归", "白芍", "熟地黄", "薏苡仁", "木瓜", "防己", "天花粉", "金银花", "白鲜皮", "人参", "白术", "甘草", "威灵仙", "牛膝", "土茯苓"],
    },
    "新伤续断汤": {
        "ingredients": ["当归", "土鳖虫", "醋乳香", "醋没药", "丹参", "煅自然铜", "烫骨碎补", "泽兰", "醋延胡索", "苏木", "续断", "桑枝", "燀桃仁"],
    },
    "柏子养心丸": {
        "ingredients": ["柏子仁", "枸杞子", "麦冬", "当归", "石菖蒲", "茯神", "玄参", "熟地黄", "甘草"],
    },
    "桃仁红花煎": {
        "ingredients": ["丹参", "赤芍", "燀桃仁", "红花", "醋香附", "醋延胡索", "醋青皮", "当归", "川芎", "地黄"],
    },
    "棕蒲散": {
        "ingredients": ["棕榈炭", "蒲黄炭", "当归", "川芎", "地黄", "炒白芍", "牡丹皮", "秦艽", "泽兰", "盐杜仲"],
    },
    "海藻玉壶汤": {
        "ingredients": ["海藻", "贝母", "陈皮", "昆布", "青皮", "川芎", "当归", "连翘", "法半夏", "甘草", "独活"],
    },
    "清胃解毒汤": {
        "ingredients": ["当归", "黄连", "生地黄", "天花粉", "连翘", "升麻", "牡丹皮", "赤芍药"],
    },
    "生血补髓汤": {
        "ingredients": ["当归", "地黄", "熟地黄", "白术", "枳壳", "荆芥", "白芍", "防风", "陈皮", "盐杜仲", "牡丹皮", "川芎", "干姜", "牛膝", "独活", "五加皮", "续断", "黄芪", "炒艾叶", "香附", "羌活", "红花", "甘草", "茯苓"],
    },
    "益气活血通脉汤": {
        "ingredients": ["葛根", "黄芪", "党参", "丹参", "川芎", "地龙", "燀桃仁"],
    },
    "续骨活血汤": {
        "ingredients": ["当归", "赤芍", "白芍", "地黄", "红花", "土鳖虫", "烫骨碎补", "煅自然铜", "续断", "积雪草", "醋乳香", "醋没药"],
    },
    "苍附导痰丸": {
        "ingredients": ["茯苓", "姜半夏", "陈皮", "甘草", "麸炒苍术", "醋香附", "制天南星", "麸炒枳壳", "生姜", "麸炒神曲"],
    },
    "菊花决明散": {
        "ingredients": ["决明子", "石决明", "木贼", "防风", "羌活", "蔓荆子", "菊花", "炙甘草", "川芎", "石膏", "黄芩片"],
    },
    "血府逐瘀汤": {
        "ingredients": ["燀桃仁", "红花", "当归", "地黄", "川芎", "赤芍", "牛膝", "桔梗", "柴胡", "枳壳", "甘草"],
    },
    "调营饮": {
        "ingredients": ["醋莪术", "川芎", "当归", "大黄", "赤芍", "醋延胡索", "瞿麦", "槟榔", "陈皮", "大腹皮", "炒葶苈子", "茯苓", "桑白皮", "细辛", "肉桂", "炙甘草", "生姜", "大枣", "白芷"],
    },
    "金匮肾气丸": {
        "ingredients": ["熟地黄", "山药", "山萸肉", "牡丹皮", "泽泻", "茯苓", "桂枝", "炮附片"],
    },
    "陀僧膏": {
        "ingredients": ["南佗僧", "赤芍", "当归", "乳香", "没药", "赤石脂", "苦参", "百草霜", "银黝", "桐油", "香油", "血竭", "孩儿茶", "川大黄"],
    },
    "鳖甲煎丸": {
        "ingredients": ["醋鳖甲", "射干", "黄芩片", "柴胡", "鼠妇虫", "干姜", "大黄", "白芍", "桂枝", "葶苈子", "石韦", "厚朴", "牡丹皮", "瞿麦", "凌霄花", "法半夏", "人参", "土鳖虫", "阿胶珠", "制蜂房", "硝石", "蜣螂", "桃仁"],
    },
    "黎峒丸": {
        "ingredients": ["牛黄", "冰片", "麝香", "阿魏", "大黄", "儿茶", "血竭", "醋乳香", "醋没药", "三七粉", "天竺黄"],
    },
})

HIGH_FREQUENCY_REVIEW_QUEUE = (
    "龙胆泻肝汤",
    "丹栀逍遥散",
    "加味逍遥散",
    "天麻钩藤饮",
    "六味地黄丸",
    "桂枝汤",
    "银翘散",
    "补中益气汤",
)

HIGH_FREQUENCY_FORMULA_PRIORITY = (
    "二陈汤", "四君子汤", "四物汤", "小柴胡汤", "血府逐瘀汤", "柴胡疏肝散",
    "参苓白术散", "藿香正气散", "天王补心丹", "左金丸", "越鞠丸", "八正散",
    "导赤散", "白头翁汤", "甘麦大枣汤", "麻黄杏仁甘草石膏汤", "白虎汤",
    "乌梅丸", "黄连阿胶汤", "五苓散", "金匮肾气丸", "黄土汤", "桂枝茯苓丸",
    "安宫牛黄丸", "至宝丹", *HIGH_FREQUENCY_REVIEW_QUEUE,
)
# 受控源域（经典名方 ~173 + SZJG 703 + 项目补充，去重后）方书二批入库（+826 首）后实测 ~2850 首。
# 上限低于源域时，排在后面的标准方会被静默截断——温病批入库（+174 首）后把真武汤等挤出目录；
# 方书二批后再次实撞：406/703 首 SZJG 标准方（右归丸、三仁汤、七味白术散、三妙丸…）被挤出，
# 因为项目补充先于标准方占位。上限的作用是给构建规模一个显式天花板，不是替代治理；
# 正确性由 fail-closed 校验守住（下方新增：标准方/经典名方必须全量在册，缺一即构建失败）。
FORMULA_CATALOG_TARGET = 3200

TABLE_FILES = {
    "T1": "tcm-syndrome-lexicon.json",
    "T2": "tcm-nature-lexicon.json",
    "T3": "tcm-location-lexicon.json",
    "T4": "tcm-treatment-principle-lexicon.json",
    "T5": "diagnostics-context-lexicon.json",
    "T6": "redflag-triage-lexicon.json",
    "T7": "engineering-jargon-lexicon.json",
    "T8": "tcm-formula-governed-catalog.json",
    "T9": "tcm-herb-identity-catalog.json",
    "T10": "clinical-required-field-matrix.json",
    "T11": "clinical-output-contract-registry.json",
    "T12": "tcm-nondrug-treatment-evidence-catalog.json",
}


def read_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


# 古籍录文的转写订正（src/data/classical-text-transcription-fixes.source.json，第七十四轮）：方书主治原文里「脚气」被语料繁简转换
# 换成了「香港脚」。只订正主治、核对说明这类原文文字；方名与出处不在这里改（方名改动会改条目 ID，须在来源里改）。
TRANSCRIPTION_FIXES = json.loads((Path(__file__).resolve().parent.parent / "src/data/classical-text-transcription-fixes.source.json").read_text(encoding="utf-8"))["fixes"]
TRANSCRIPTION_FIXED_KEYS = {"indications", "standardIndications", "adjudicatedIndications", "verification"}


def fix_transcription(value: object) -> object:
    if isinstance(value, str):
        for fix in TRANSCRIPTION_FIXES:
            value = value.replace(fix["wrong"], fix["right"])
        return value
    if isinstance(value, list):
        return [fix_transcription(item) for item in value]
    if isinstance(value, dict):
        return {key: fix_transcription(item) for key, item in value.items()}
    return value


def with_transcription_fixes(entries: list) -> list:
    return [{key: (fix_transcription(item) if key in TRANSCRIPTION_FIXED_KEYS else item) for key, item in entry.items()} for entry in entries]


def write_json(path: Path, value: object) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def stable_id(prefix: str, *parts: str) -> str:
    suffix = hashlib.sha256("\0".join(parts).encode("utf-8")).hexdigest()[:12].upper()
    return f"{prefix}-{suffix}"


def compact(value: object) -> str:
    return "".join(str(value or "").split()).strip()


def syndrome_token(value: object) -> str:
    """Mirror the runtime T1 resolver: canonical term wins, aliases must be unique."""
    text = unicodedata.normalize("NFKC", str(value or ""))
    text = re.sub(r"[\s，,。；;：:、（）()【】\[\]“”'\"]+", "", text).strip()
    return re.sub(r"(?:证候|证|型)$", "", text)


def syndrome_resolution_maps() -> tuple[dict[str, dict[str, Any]], dict[str, list[dict[str, Any]]]]:
    payload = read_json(DATA_ROOT / "tcm-syndrome-lexicon.json")
    entries = [*payload.get("entries", []), *payload.get("clinicalExtensions", [])]
    canonical_by_token: dict[str, dict[str, Any]] = {}
    alias_candidates_by_token: defaultdict[str, list[dict[str, Any]]] = defaultdict(list)
    for entry in entries:
        token = syndrome_token(entry.get("canonical"))
        if token and token not in canonical_by_token:
            canonical_by_token[token] = entry
        for alias in entry.get("aliases") or []:
            token = syndrome_token(alias)
            if token and all(candidate["id"] != entry["id"] for candidate in alias_candidates_by_token[token]):
                alias_candidates_by_token[token].append(entry)
    return canonical_by_token, dict(alias_candidates_by_token)


def resolve_syndrome_id(
    value: object,
    canonical_by_token: dict[str, dict[str, Any]],
    alias_candidates_by_token: dict[str, list[dict[str, Any]]],
) -> str | None:
    token = syndrome_token(value)
    canonical = canonical_by_token.get(token)
    if canonical:
        return canonical["id"]
    candidates = alias_candidates_by_token.get(token, [])
    return candidates[0]["id"] if len(candidates) == 1 else None


def formula_identity_key(value: object) -> str:
    """Canonical formula identity used to prevent silent same-name/variant overwrites."""
    text = compact(value)
    text = re.sub(r"[（(]?《[^》]{2,80}》[）)]?", "", text)
    text = re.sub(r"[·•，,。；;：:（）()【】\[\]“”\"']", "", text)
    return re.sub(r"(?:加减方?|化裁方?|加味方?)$", "", text).strip()


def official_source_indication(value: object) -> str:
    """Return the clinical clause carried by an official classic source record.

    The former builder joined the composition source and the separate indication index only by
    formula name, then discarded a sourceOriginal clinical quote when the second file had no row.
    That made a verified formula identity appear indication-less. Keep the quoted official clause
    as an indication fallback; historical workbook variants are deliberately excluded.
    """
    text = compact(value)
    if not text:
        return ""
    quoted = re.findall(r"[“\"]([^”\"]{2,1000})[”\"]", text)
    return "；".join(quoted) if quoted else text


PREPARATION_MORPHOLOGY = DATA_ROOT / "tcm-herb-preparation-morphology.source.json"
PREPARATION_MORPHOLOGY_REF = "SRC-HERB-PREPARATION-MORPHOLOGY"
NONPHARMACOPOEIA_DOSE = DATA_ROOT / "tcm-herb-nonpharmacopoeia-dose.source.json"
NONPHARMACOPOEIA_DOSE_REF = "SRC-HERB-NONPHARMACOPOEIA-DOSE"


def _morphology() -> dict[str, Any]:
    payload = read_json(PREPARATION_MORPHOLOGY)
    prefixes = sorted({compact(value) for value in payload.get("prefixes", []) if compact(value)}, key=lambda value: (-len(value), value))
    suffixes = [(compact(item.get("suffix")), compact(item.get("preparation"))) for item in payload.get("suffixes", []) if compact(item.get("suffix"))]
    no_merge = [compact(value) for value in (payload.get("noPreparationMergeBases") or {}).get("names", []) if compact(value)]
    return {"prefixes": prefixes, "suffixes": suffixes, "minBase": int(payload.get("minBaseLength") or 2), "noMerge": no_merge}


def split_prepared_herb_name(raw_name: str, resolution_index: dict[str, dict[str, Any]]) -> tuple[dict[str, Any], str] | None:
    """同一规则的构建期实现（运行时见 src/lib/tcm-herb-identity.ts preparedHerbNameBase）：
    前缀从长到短逐个试，再试「去后缀」与「前缀＋去「片」」；余下部分至少两个字、是可自动解析且非歧义的药名才成立。"""
    morphology = _morphology()
    min_base = morphology["minBase"]

    no_merge = set(morphology["noMerge"])

    def usable(name: str, prefix: str = "") -> dict[str, Any] | None:
        # 不合并名单只管炮制品（炒神曲、焦神曲）；「生」是生品，等于原药本身。
        if len(name) < min_base or is_identity_indeterminate_herb_name(name) or (name in no_merge and prefix != "生"):
            return None
        row = resolution_index.get(name)
        if not row or not row.get("autoResolvable") or not row.get("canonicalName") or row.get("status") == "ambiguous":
            return None
        return row

    for prefix in morphology["prefixes"]:
        if not raw_name.startswith(prefix) or len(raw_name) <= len(prefix):
            continue
        rest = raw_name[len(prefix):]
        # 同一个炮制字叠写（炒炒白术）不是构词：余下部分自己又以同一前缀开头时不成立。
        if rest.startswith(prefix):
            continue
        # 「生熟地」「生炙草」「生熟干地黄」是生、熟（炙）两种规格并写，不是「生」＋一味药：余下部分本身以炮制字开头时不成立。
        if prefix == "生" and (rest.startswith("熟") or any(rest.startswith(other) for other in morphology["prefixes"])):
            continue
        row = usable(rest, prefix)
        if row:
            return row, prefix
        for suffix, _ in morphology["suffixes"]:
            if suffix == "片" and rest.endswith(suffix):
                row = usable(rest[: -len(suffix)], prefix)
                if row:
                    return row, prefix
    for suffix, preparation in morphology["suffixes"]:
        # 同一后缀叠写（荆芥穗炭炭）不是构词。
        if raw_name.endswith(suffix) and len(raw_name) > len(suffix) and not raw_name[: -len(suffix)].endswith(suffix):
            row = usable(raw_name[: -len(suffix)])
            if row:
                return row, preparation
    return None


def _collect_names(node: Any, keys: set[str], out: set[str], inside: bool = False) -> None:
    if isinstance(node, dict):
        for key, value in node.items():
            _collect_names(value, keys, out, key in keys)
    elif isinstance(node, list):
        for value in node:
            _collect_names(value, keys, out, inside)
    elif isinstance(node, str) and inside:
        name = compact(node)
        if 2 <= len(name) <= 8:
            out.add(name)


def system_herb_name_universe() -> set[str]:
    """系统会写出或读到的药名：方剂目录各来源的组成、原方组成表（原写法与「炮制＋药名」）、教材组成与加减、炮制规格表、知识库药名与别名。"""
    names: set[str] = set()
    for path in (FORMULA_SOURCE, VERIFIED_FORMULAS, FORMULA_STANDARD_SOURCE, CATALOG_COLLATION):
        if path.is_file():
            _collect_names(read_json(path), {"ingredients", "composition", "ingredientNames"}, names)
    original = DATA_ROOT / "tcm-formula-original-compositions.json"
    if original.is_file():
        for entry in read_json(original).get("entries", []):
            if entry.get("scope") == "lineage":
                # 专属方的古方炮制写法只随原方按书查阅，不扩展全局饮片名称表。
                continue
            for herb in entry.get("herbs", []):
                base = compact(herb.get("herb"))
                for value in (base, compact(herb.get("written"))):
                    if value:
                        names.add(value)
                preparation = compact(herb.get("preparation"))
                # 原药名已带这一炮制（炮姜＋炮、焦栀子＋焦）时不再拼出叠写名。
                if base and preparation and not (base.startswith(preparation) or (preparation == "炭" and base.endswith("炭"))):
                    names.add(f"{base}炭" if preparation == "炭" else f"{preparation}{base}")
    textbook = DATA_ROOT / "tcm-textbook-syndrome-formula-table.json"
    if textbook.is_file():
        _collect_names(read_json(textbook), {"composition", "herbs"}, names)
    forms = DATA_ROOT / "tcm-herb-processing-forms.source.json"
    if forms.is_file():
        for rule in read_json(forms).get("rules", []):
            for value in (rule.get("form"), rule.get("herb")):
                if compact(value):
                    names.add(compact(value))
    purpose = DATA_ROOT / "tcm-herb-purpose-processing.json"
    if purpose.is_file():
        for row in read_json(purpose).get("herbs", []):
            herb = compact(row.get("herb"))
            for form in row.get("forms", []):
                prefix = compact(form.get("prefix"))
                if not herb:
                    continue
                if prefix == "炭":
                    names.update({f"{herb}炭", f"{herb[:-1]}炭"})
                elif prefix == "蜜":
                    names.update({f"蜜{herb}", f"炙{herb}"})
                elif prefix:
                    names.add(f"{prefix}{herb}")
    if TCM_KNOWLEDGE.is_file():
        for herb in read_json(TCM_KNOWLEDGE).get("herbs", []):
            for value in [herb.get("name"), *(herb.get("aliases") or [])]:
                if compact(value) and len(compact(value)) <= 8:
                    names.add(compact(value))
    return names


def build_herb_catalog() -> tuple[dict[str, Any], dict[str, dict[str, Any]]]:
    if not HERB_MAPPING_SOURCE.is_file():
        raise SystemExit(f"Herb mapping source not found: {HERB_MAPPING_SOURCE}")
    with HERB_MAPPING_SOURCE.open(encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.DictReader(handle))
    supplement_payload = read_json(HERB_IDENTITY_SUPPLEMENTS)
    supplements = supplement_payload.get("entries", [])

    by_standard: dict[str, list[dict[str, str]]] = defaultdict(list)
    candidates_by_input: dict[str, list[dict[str, str]]] = defaultdict(list)
    ambiguous_groups: list[dict[str, str]] = []
    for row in rows:
        normalized = {key: compact(value) for key, value in row.items()}
        input_name = normalized.get("input_name", "")
        standard_name = normalized.get("standard_name", "")
        mapping_type = normalized.get("mapping_type", "")
        if mapping_type == "AMBIGUOUS_GROUP" or not standard_name:
            ambiguous_groups.append(normalized)
            continue
        by_standard[standard_name].append(normalized)
        if input_name:
            candidates_by_input[input_name].append(normalized)

    standard_names = set(by_standard)
    resolution_index: dict[str, dict[str, Any]] = {}
    ambiguities: list[dict[str, Any]] = []
    for input_name, candidates in sorted(candidates_by_input.items()):
        all_targets = sorted({item["standard_name"] for item in candidates})
        high_targets = sorted({
            item["standard_name"] for item in candidates
            if item.get("confidence") == "high"
        })
        if input_name in standard_names:
            resolution = {"canonicalName": input_name, "status": "exact_standard_name", "autoResolvable": True}
        elif len(high_targets) == 1:
            resolution = {"canonicalName": high_targets[0], "status": "unique_high_confidence", "autoResolvable": True}
        elif len(all_targets) == 1:
            source_backed = all(item.get("source_basis") and item.get("source_url") for item in candidates)
            resolution = {
                "canonicalName": all_targets[0],
                "status": "unique_source_backed" if source_backed else "unique_mapping_requires_review",
                "autoResolvable": source_backed,
            }
        else:
            resolution = {"canonicalName": None, "status": "ambiguous", "candidates": all_targets, "autoResolvable": False}
            ambiguities.append({"inputName": input_name, "candidates": all_targets})
        resolution_index[input_name] = resolution

    for item in supplements:
        input_name = compact(item.get("inputName"))
        canonical_name = compact(item.get("canonicalName")) or None
        candidates = [compact(value) for value in item.get("candidates", []) if compact(value)]
        auto_resolvable = bool(item.get("autoResolvable")) and bool(canonical_name)
        resolution_index[input_name] = {
            "canonicalName": canonical_name,
            "status": "source_backed_clinical_extension" if auto_resolvable else "ambiguous",
            "autoResolvable": auto_resolvable,
            "sourceRefs": supplement_payload["governance"]["sourceRefs"],
            **({"preparation": item["preparation"]} if item.get("preparation") else {}),
            **({"medicinalPart": item["medicinalPart"]} if item.get("medicinalPart") else {}),
            **({"doseCatalogStatus": item["doseCatalogStatus"]} if item.get("doseCatalogStatus") else {}),
            **({"doseCanonicalName": item["doseCanonicalName"]} if item.get("doseCanonicalName") else {}),
            **({"candidates": candidates} if candidates else {}),
            **({"ambiguityGroup": item["ambiguityGroup"]} if item.get("ambiguityGroup") else {}),
        }

    # 炮制品透明构词（tcm-herb-preparation-morphology.source.json，运行时 tcm-herb-identity.ts 读同一份）。
    # 第五十三轮之前这条构词只套在深圳调剂标准附录的名字上，原方组成表、炮制规格表、教材组成与加减写出的
    # 「土炒白术、制苍术、炒升麻」身份查不到：处方核对栏写「身份待核、剂量来源无」，剂量层却按另一份前缀表早已按药典核过。
    # 现在对系统会写出或读到的全部药名逐个应用；附录名字仍记原来的来源引用，其余记构词规则本身。
    official_ingredient_names = {
        compact(value)
        for formula in read_json(FORMULA_STANDARD_SOURCE).get("entries", [])
        for value in formula.get("ingredients", [])
        if compact(value)
    }
    # 药典外参考用量表（tcm-herb-nonpharmacopoeia-dose.source.json，每条至少两条出处）里的别名：剂量层早按它核对，身份目录此前不认。
    for entry in read_json(NONPHARMACOPOEIA_DOSE).get("entries", []):
        target = resolution_index.get(compact(entry.get("herb")))
        if not target or not target.get("autoResolvable") or not target.get("canonicalName"):
            continue
        for alias in entry.get("aliases") or []:
            alias = compact(alias)
            if alias and alias not in resolution_index:
                resolution_index[alias] = {
                    "canonicalName": target["canonicalName"],
                    "status": "source_backed_clinical_extension",
                    "autoResolvable": True,
                    "sourceRefs": [NONPHARMACOPOEIA_DOSE_REF],
                    **({"doseCanonicalName": target["doseCanonicalName"]} if target.get("doseCanonicalName") else {}),
                }
    # 构词按不动点迭代：运行时面对的是完整的表，构建期也要在完整的表上算（炒黑姜炭先试「炒＋黑姜炭」，而黑姜炭本身也是构词行）。
    universe = sorted((official_ingredient_names | system_herb_name_universe()) - set(resolution_index))
    morphology_rows: dict[str, dict[str, Any]] = {}
    for _ in range(4):
        lookup = {**resolution_index, **morphology_rows}
        next_rows: dict[str, dict[str, Any]] = {}
        for raw_name in universe:
            split = split_prepared_herb_name(raw_name, {key: value for key, value in lookup.items() if key != raw_name})
            if not split:
                continue
            base, preparation = split
            next_rows[raw_name] = {
                "canonicalName": base["canonicalName"],
                "status": "source_backed_preparation_form",
                "autoResolvable": True,
                "sourceRefs": ["SRC-SZJG-TCM-FORMULA-2011"] if raw_name in official_ingredient_names else [PREPARATION_MORPHOLOGY_REF],
                "preparation": preparation,
                **({"doseCanonicalName": base["doseCanonicalName"]} if base.get("doseCanonicalName") else {}),
            }
        if next_rows == morphology_rows:
            break
        morphology_rows = next_rows
    resolution_index.update(morphology_rows)

    entries = []
    for standard_name, mappings in sorted(by_standard.items()):
        first = mappings[0]
        variants = []
        seen = set()
        for item in mappings:
            name = item.get("input_name", "")
            if not name or name in seen:
                continue
            seen.add(name)
            variants.append({
                "name": name,
                "mappingType": item.get("mapping_type", ""),
                "confidence": item.get("confidence", ""),
                "sourceBasis": item.get("source_basis", ""),
                "sourceUrl": item.get("source_url", ""),
                "mappingAction": item.get("mapping_action", ""),
                "note": item.get("note", ""),
            })
        entries.append({
            "standardName": standard_name,
            "inChp2020": first.get("in_chp2020") == "Y",
            "chpEntryId": first.get("chp_entry_id") or None,
            "riskTags": sorted({tag for item in mappings for tag in item.get("risk_tags", "").split("|") if tag}),
            "variants": variants,
        })

    supplemental_canonical_names = sorted({
        compact(item.get("canonicalName"))
        for item in supplements
        if compact(item.get("canonicalName")) and compact(item.get("canonicalName")) not in by_standard
    })
    for standard_name in supplemental_canonical_names:
        entries.append({
            "standardName": standard_name,
            "inChp2020": False,
            "chpEntryId": None,
            "riskTags": [],
            "variants": [],
            "catalogStatus": "project_clinical_extension_not_pharmacopoeia_entry",
            "sourceRefs": supplement_payload["governance"]["sourceRefs"],
        })
    entries.sort(key=lambda item: item["standardName"])

    status_counts: dict[str, int] = defaultdict(int)
    for value in resolution_index.values():
        status_counts[value["status"]] += 1
    review_queue = []
    for input_name, resolution in sorted(resolution_index.items()):
        if resolution.get("autoResolvable"):
            continue
        review_queue.append({
            "id": stable_id("TCM-HERB-IDENTITY-REVIEW", input_name),
            "inputName": input_name,
            "status": "awaiting_evidence_adjudication",
            "candidates": resolution.get("candidates", []),
            "serviceLevel": {"triageBusinessDays": 1, "adjudicationBusinessDays": 5},
            "requiredEvidence": ["authoritative_source_locator", "HIS_local_code_or_dispensing_identity_when_available"],
            "reviewPolicy": "两名获机构授权的临床知识治理人员独立一致；涉及真实处方调剂时仍按机构处方审核职责执行。",
        })

    payload = {
        "schemaVersion": "tcm-herb-identity-catalog-v2",
        "source": {
            # Keep the governed locator portable even when a clean worktree supplies the same
            # source through TCM_HERB_MAPPING_SOURCE from the sibling data repository.
            "file": HERB_MAPPING_SOURCE_REF,
            "sha256": sha256(HERB_MAPPING_SOURCE),
            "rowCount": len(rows),
        },
        "supplementSource": {
            "file": HERB_IDENTITY_SUPPLEMENTS.name,
            "sha256": sha256(HERB_IDENTITY_SUPPLEMENTS),
            "rowCount": len(supplements),
        },
        "governance": {
            "status": "generated_mapping_plus_source_backed_clinical_extensions",
            "resolutionPolicy": "exact standard name > unique high-confidence target > source-backed unique target/extension > unresolved review queue > ambiguous/fail-closed",
            "runtimePolicy": "仅 autoResolvable=true 且 canonicalName 非空的输入可自动归一；待复核和歧义输入一律不得自动落药。",
            "scopeNote": "联网检索可用于收集权威来源和完成知识治理，但不能替代真实处方依法依规的审核职责；多目标别名保持 fail-closed。",
        },
        "summary": {
            "standardNameCount": len(entries),
            "ambiguousInputCount": sum(value["status"] == "ambiguous" for value in resolution_index.values()),
            "resolutionStatusCounts": dict(sorted(status_counts.items())),
        },
        "entries": entries,
        "resolutionIndex": resolution_index,
        "ambiguities": ambiguities,
        "ambiguousGroups": ambiguous_groups,
        "reviewQueue": review_queue,
    }
    write_json(HERB_OUTPUT, payload)
    return payload, resolution_index


def lexicon_terms(file_name: str, list_key: str = "entries") -> list[tuple[str, list[str]]]:
    payload = read_json(DATA_ROOT / file_name)
    terms = []
    entries = [*payload.get(list_key, [])]
    if file_name in {"tcm-syndrome-lexicon.json", "tcm-treatment-principle-lexicon.json"}:
        entries.extend(payload.get("clinicalExtensions", []))
    for item in entries:
        names = [compact(item.get("canonical")), *[compact(value) for value in item.get("aliases", [])]]
        terms.append((item["id"], [name for name in names if len(name) >= 2]))
    return terms


def derived_tag_ids(text: str, lexicon: list[tuple[str, list[str]]]) -> list[str]:
    return sorted({item_id for item_id, terms in lexicon if any(term in text for term in terms)})


def load_name_composition_actions() -> dict[tuple[str, str], dict[str, Any]]:
    """(方名, 出处) → 甲方核定表落地动作：restore（恢复组成）/ drop（剔除）/ rename（题名规范）。

    与下面的 load_name_composition_mismatches 分工：那个只管「判否 → 剔除」；
    这个承载甲方 2026-08-09 核定表的**具体处置**——医生给出了通行组成的，恢复而不是剔除。

    边界（重要）：本表只决定**这方由哪些药组成**与**叫什么名**。
    剂量边界一向由药典层逐味单独计算，不取自本表；毒性/管制药材的自动剂量排除亦不受影响。
    """
    payload = read_json(NAME_COMPOSITION_ADJUDICATIONS)
    actions: dict[tuple[str, str], dict[str, Any]] = {}
    for entry in payload.get("entries", []):
        action = compact(entry.get("approvedAction"))
        display = compact(entry.get("approvedDisplayName"))
        if not action and not display:
            continue
        formula_name = compact(entry.get("formulaName"))
        source = compact(entry.get("source"))
        if not (formula_name and source):
            raise SystemExit(f"approved action row is incomplete: {entry}")
        if action == "restore":
            composition = compact(entry.get("approvedComposition"))
            if not composition:
                raise SystemExit(f"approvedAction=restore 缺 approvedComposition: {formula_name}")
            ingredients = [compact(part) for part in composition.replace("，", "、").split("、")]
            ingredients = [part for part in ingredients if part]
            if len(ingredients) < 2:
                raise SystemExit(f"approvedComposition 解析出的药味过少: {formula_name} -> {ingredients}")
        elif action == "drop":
            if not compact(entry.get("approvedDropReason")):
                raise SystemExit(f"approvedAction=drop 缺 approvedDropReason: {formula_name}")
            ingredients = []
        elif action:
            raise SystemExit(f"未知 approvedAction: {formula_name} = {action}")
        else:
            ingredients = []
        actions[(formula_name, source)] = {
            "action": action, "ingredients": ingredients, "displayName": display,
            "reason": compact(entry.get("approvedDropReason")) or compact(entry.get("doctorVerdictText")),
        }
    return actions


def load_name_composition_mismatches() -> dict[tuple[str, str], dict[str, Any]]:
    """(方名, 出处) → 名实不符裁定。只收 verdict=mismatched 且 confidence=high 的行。

    fail-closed 的方向在这里是**反的**，要想清楚：这张表的作用是「取消资格」，
    所以宁可少收也不能多收——错误地取消一条正当条目的资格，等于凭空少给医生一个方名。
    因此 unknown / low-confidence 一律不取消资格，只留在源表里当人工复核待办。
    """
    payload = read_json(NAME_COMPOSITION_ADJUDICATIONS)
    entries = payload.get("entries", [])
    if not entries:
        raise SystemExit("name-composition adjudication table is empty")
    resolved: dict[tuple[str, str], dict[str, Any]] = {}
    for entry in entries:
        verdict = compact(entry.get("verdict"))
        if verdict not in {"consistent", "unknown", "mismatched"}:
            raise SystemExit(f"name-composition adjudication has unknown verdict: {entry}")
        # 医生裁定优先于机器裁定（2026-08-09 中医师逐条核定 109 条 unknown）。
        # 机器判 unknown 的绝大多数理由是「同名异方，无法确认通行组成」——那正是需要人来定的，
        # 有了人的裁定就不该再让 unknown 挡着。
        doctor_verdict = compact(entry.get("doctorVerdict"))
        if doctor_verdict:
            if doctor_verdict not in {"consistent", "mismatched"}:
                raise SystemExit(f"name-composition adjudication has unknown doctorVerdict: {entry}")
            if doctor_verdict != "mismatched":
                continue
            # 医生裁定不看 confidence：人已经逐条给了依据定位与链接。
            formula_name = compact(entry.get("formulaName"))
            source = compact(entry.get("source"))
            reason = compact(entry.get("doctorVerdictText")) or compact(entry.get("reason"))
            if not (formula_name and source and reason):
                raise SystemExit(f"doctor-reviewed adjudication row is incomplete: {entry}")
            key = (formula_name, source)
            if key in resolved:
                raise SystemExit(f"name-composition adjudication has duplicate row: {formula_name}@{source}")
            resolved[key] = {"reason": reason, "recorded": entry.get("recordedIngredients") or [], "by": "doctor"}
            continue
        if verdict != "mismatched":
            continue
        if compact(entry.get("confidence")) != "high":
            # 低置信的 mismatched 不取消资格：取消一条正当条目的代价高于留着一个错名。
            continue
        formula_name = compact(entry.get("formulaName"))
        source = compact(entry.get("source"))
        reason = compact(entry.get("reason"))
        if not (formula_name and source and reason):
            raise SystemExit(f"name-composition adjudication row is incomplete: {entry}")
        key = (formula_name, source)
        if key in resolved:
            raise SystemExit(f"name-composition adjudication has duplicate row: {formula_name}@{source}")
        resolved[key] = {"reason": reason, "recorded": entry.get("recordedIngredients") or [], "by": "machine"}
    return resolved


# 裁定的证据等级。中医师 2026-08-09 报告的硬要求：「把底本、卷次、原文、标准化药名、
# 推断等级分列保存，避免把推断值伪装成原文值」。前两级是**原文值**，后两级是**推断值**。
IDENTITY_ADJUDICATION_TIERS = {
    "source_text_explicit",      # 原书/源书同方明确写「白芍药/赤芍药」
    "parallel_edition_explicit", # 可确认的同方异本明确写出品种
    "same_book_parallel",        # 同书同治法平行方明确，或炮制写法具有较强指向
    "formula_intent_inference",  # 方义推断
}
IDENTITY_ADJUDICATION_INFERRED_TIERS = {"same_book_parallel", "formula_intent_inference"}


def identity_adjudication_evidence_tier(entry: dict[str, Any]) -> str:
    """裁定行的证据等级。**推导只此一处**，测试与下游一律读这个函数的结果。

    批次 1（ADJ-20260725）作者时没有这个字段。不追溯标注、也不默认它们都是原文值：
    按「evidence 文本里是否字面出现所裁的那个品种名」确定性推导——
    「《脉因证治》同方明载：升麻、柴胡、白芍…」里有「白芍」⇒ 原文值；
    「同栝蒌桂枝汤 inheritance」「推断：配伍荆芥薄荷疏风解毒…」里没有 ⇒ 推断值。
    实测批次 1 的 154 行按此分成 145 原文 / 9 推断，与逐条抽查一致。
    """
    declared = compact(entry.get("evidenceTier"))
    if declared:
        if declared not in IDENTITY_ADJUDICATION_TIERS:
            raise SystemExit(f"T8 ingredient identity adjudication has unknown evidenceTier: {declared}")
        return declared
    resolved = compact(entry.get("resolvedIngredient"))
    evidence = f"{compact(entry.get('evidence'))}{compact(entry.get('basis'))}"
    return "source_text_explicit" if resolved and resolved in evidence else "formula_intent_inference"


def variety_candidate_names(raw_name: object, resolution_index: dict[str, dict[str, Any]]) -> list[str]:
    """歧义属名的受控候选品种集（芍药→[白芍,赤芍]、皂角→[大皂角,猪牙皂]）。

    候选集直接取 T9 解析索引给出的 candidates，**不在这里另写一份属名→品种表**：
    另写一份就是「同一判据两处各写各的」，T9 增补一个品种时这里会悄悄过时。
    """
    row = resolution_index.get(compact(raw_name))
    if not row:
        return []
    return [compact(value) for value in (row.get("candidates") or []) if compact(value)]


def load_ingredient_identity_adjudications(
    resolution_index: dict[str, dict[str, Any]],
) -> dict[tuple[str, str], dict[str, str]]:
    """(方名, 原文药名) → 裁定品种。每一条都 fail-closed 校验。

    赤芍与白芍在现代功效上侧重不同（清热凉血散瘀 vs 养血敛阴柔肝），数据库中必须严格区分，
    猜错不是少给剂量而是给反了方向。所以这里宁可拒绝入库也不接受任何无法逐条证成的行。

    但「功效方向相反」不宜作为绝对表述（中医师 2026-08-09 报告的更正）：古籍中的裸「芍药」
    还涉及时代、底本与后世方名演变，不能仅凭现代功效标签倒推为唯一原文。因此本表分两层——
    **目录值**取裁定品种（剂量才编译得出来），**身份核验**在裁定属推断级时接受两个品种
    （见 variety_flexible_ingredients）：宁可少给一个方名不可给错一个方名，反过来也不该
    因为一次方义推断猜错就把医生的方名剥掉。
    """
    payload = read_json(INGREDIENT_IDENTITY_ADJUDICATIONS)
    entries = payload.get("entries", [])
    if len(entries) < INGREDIENT_IDENTITY_ADJUDICATION_FLOOR:
        raise SystemExit(
            "T8 ingredient identity adjudication table must contain at least "
            f"{INGREDIENT_IDENTITY_ADJUDICATION_FLOOR} rows; found {len(entries)}"
        )
    resolved: dict[tuple[str, str], dict[str, str]] = {}
    for entry in entries:
        formula_name = compact(entry.get("formulaName"))
        raw_ingredient = compact(entry.get("rawIngredient"))
        resolved_ingredient = compact(entry.get("resolvedIngredient"))
        if not (formula_name and raw_ingredient and resolved_ingredient):
            raise SystemExit(f"T8 ingredient identity adjudication row is incomplete: {entry}")
        if (formula_name, raw_ingredient) in resolved:
            raise SystemExit(
                f"T8 ingredient identity adjudication has duplicate row: {formula_name}->{raw_ingredient}"
            )
        # 裁定必须落到 T9 里真实存在且可自动解析的标准名，否则它解不出剂量边界，写了也没用。
        target = resolution_index.get(resolved_ingredient)
        if not target or not target.get("autoResolvable"):
            raise SystemExit(
                "T8 ingredient identity adjudication resolves to a name that T9 cannot auto-resolve: "
                f"{formula_name}->{raw_ingredient}->{resolved_ingredient}"
            )
        if not compact(entry.get("evidence")):
            raise SystemExit(
                f"T8 ingredient identity adjudication row lacks evidence: {formula_name}->{raw_ingredient}"
            )
        resolved[(formula_name, raw_ingredient)] = {
            "resolvedIngredient": resolved_ingredient,
            "evidence": compact(entry.get("evidence")),
            "basis": compact(entry.get("basis")),
            "evidenceTier": identity_adjudication_evidence_tier(entry),
        }
    return resolved


def load_variety_branches() -> dict[str, dict[str, Any]]:
    """后世版本分叉：同一首方在后世既有赤芍本也有白芍本，两个都算数。

    典型是犀角地黄汤——《千金》原文仅作「芍药」；《保婴撮要》所引济生方作赤芍药；
    《成方切用》《医宗金鉴》又作白芍药。中医师 2026-08-09 B 表复核结论是
    「维持目录值不改，按版本分叉登记」：不能用「清热凉血所以必为赤芍」的方义
    去替代版本事实，也不能为了单一目录值牺牲版本真实性。
    """
    payload = read_json(INGREDIENT_IDENTITY_ADJUDICATIONS)
    branches: dict[str, dict[str, Any]] = {}
    for entry in payload.get("varietyBranches", []):
        formula_name = compact(entry.get("formulaName"))
        recorded = compact(entry.get("recordedVariety"))
        attested = [compact(value) for value in (entry.get("alsoAttested") or []) if compact(value)]
        if not (formula_name and recorded and attested):
            raise SystemExit(f"T8 variety branch row is incomplete: {entry}")
        if not compact(entry.get("evidence")):
            raise SystemExit(f"T8 variety branch row lacks evidence: {formula_name}")
        branches[formula_name] = {
            "recordedVariety": recorded,
            "alsoAttested": attested,
            "evidence": compact(entry.get("evidence")),
            "basis": compact(entry.get("basis")),
        }
    return branches


COLLATION_ADMINISTRATIONS = {"internal", "external", "historical_only"}


def load_catalog_collation() -> dict[str, Any]:
    """目录条目级校勘：新增 / 组成重录 / 章节伪方删除（ADJ-COLLATION-20260809）。

    落地口径（每一条都 fail-closed 校验，宁可构建失败也不静默降级）：
    · properNameInSource=false（原书无专名、据组成或用途拟名）⇒ 不得取得方名锁定资格。
      拟名不能冒充古方专名去命名医生的处方——这是校勘说明自己写下的原则。
    · administration=external（洗/涂/纳肛/外敷）⇒ 同样不取得方名锁定资格：
      外治法不应命名内服处方。
    · administration=historical_only（钩吻/铅/砷等历史毒物，或药材已不可辨识）
      ⇒ 连检索资格一并取消，只作古籍数据留档，不进入任何候选池、不进入证据上下文。
    · 组成只记药名不记古方原量：宋代剂量不可直接换算为现代临床处方，
      原量留在 recordedComposition 供人工回源，绝不进入剂量编译。
    """
    payload = read_json(CATALOG_COLLATION)
    additions: list[dict[str, Any]] = []
    rewrites: dict[tuple[str, str], dict[str, Any]] = {}
    seen_names: set[str] = set()
    for entry in payload.get("entries", []):
        name = compact(entry.get("name"))
        action = compact(entry.get("action"))
        administration = compact(entry.get("administration"))
        ingredients = [compact(value) for value in (entry.get("ingredients") or []) if compact(value)]
        if not (name and ingredients):
            raise SystemExit(f"T8 catalog collation row is incomplete: {entry}")
        if action not in {"add", "rewrite"}:
            raise SystemExit(f"T8 catalog collation row has unknown action: {name}->{action}")
        if administration not in COLLATION_ADMINISTRATIONS:
            raise SystemExit(f"T8 catalog collation row has unknown administration: {name}->{administration}")
        if not compact(entry.get("source")):
            raise SystemExit(f"T8 catalog collation row lacks a source: {name}")
        if not compact(entry.get("evidenceUrl")):
            raise SystemExit(f"T8 catalog collation row lacks an evidence url: {name}")
        if len(ingredients) != len(set(ingredients)):
            # 重复药味正是章节合抄的签名。拆出来的子方再出现重复，说明这一条也没拆干净。
            raise SystemExit(f"T8 catalog collation row has duplicate ingredients: {name}")
        if name in seen_names:
            raise SystemExit(f"T8 catalog collation has duplicate row: {name}")
        seen_names.add(name)
        record = {
            **entry,
            "name": name,
            "ingredients": ingredients,
            "identityLockAllowed": bool(entry.get("properNameInSource")) and administration == "internal",
            "retrievalAllowed": administration != "historical_only",
        }
        if action == "add":
            additions.append(record)
        else:
            replaced = entry.get("replaceSourceOf") or {}
            key = (compact(replaced.get("name")) or name, compact(replaced.get("source")))
            if not key[1]:
                raise SystemExit(f"T8 catalog collation rewrite must name the entry it replaces: {name}")
            rewrites[key] = record
    removals = {}
    for entry in payload.get("removals", []):
        name = compact(entry.get("name"))
        reason = compact(entry.get("reason"))
        if not (name and reason):
            raise SystemExit(f"T8 catalog collation removal is incomplete: {entry}")
        removals[(name, compact(entry.get("source")))] = reason
    return {
        "additions": additions,
        "rewrites": rewrites,
        "removals": removals,
        "adjudicationRef": compact(payload.get("adjudicationRef")),
    }


def resolve_catalog_removals(
    name_composition_actions: dict[tuple[str, str], dict[str, Any]],
    name_composition_mismatches: dict[tuple[str, str], dict[str, Any]],
    collation_removals: dict[tuple[str, str], str],
) -> dict[tuple[str, str], str]:
    """把「从目录里去掉一条方」的**全部**决定汇合成一份。

    本仓库最常复发的缺陷形状就是「同一条判据在两处各写各的」。删除判据现在有三个来源
    （甲方核定表 approvedAction=drop、机器裁定 mismatched+high、本次章节伪方校勘），
    分散判断迟早会出现「A 表说删、B 表说恢复」而按代码顺序静默决出胜负。
    这里显式冲突即 fail-closed：恢复与删除撞在同一条上，构建直接失败，由人来裁。
    """
    removals: dict[tuple[str, str], str] = {}
    for key, action in name_composition_actions.items():
        if action["action"] == "drop":
            removals[key] = "name_composition_approved_drop"
    for key in name_composition_mismatches:
        action = name_composition_actions.get(key)
        if action and action["action"] == "restore":
            continue
        removals.setdefault(key, "name_composition_mismatch_high_confidence")
    for key, reason in collation_removals.items():
        action = name_composition_actions.get(key)
        if action and action["action"] == "restore":
            raise SystemExit(
                f"T8 catalog disposition conflict: collation removes {key} but the approved action restores it"
            )
        removals[key] = f"collated_chapter_split:{reason}"
    return removals


# 方名是章节题、记录的组成是多方合抄——这样的组成不可能是一张处方。
# 判据只用**结构**，不做古籍判断：方名不以剂型词收尾、以「方」收尾、带枚举标记（及/并/、/诸），
# 且组成 ≥8 味。中医师独立核定过的 4 条（治痔疮及谷道痒痛方、妊娠随月养胎及服药方、
# 治伤寒胸闷、腹满方、治天行诸病方）全部命中本判据，无一漏网。
# 处置是**取消资格而不是删除**：这 4 条之外的没有逐条回源核过，不能凭结构特征就删掉古籍记录；
# 但一个 32 味的章节合抄组成绝不能拿去命名或编译剂量——实测其中 10 条此前可剂量编译。
FORMULA_DOSAGE_FORM_SUFFIX = re.compile(r"(?:汤|丸|散|膏|丹|饮|煎|酒|片|胶囊|颗粒|锭|饼|栓|露|浆|油|汁|茶|锭子)$")
COLLATED_CHAPTER_ENUMERATION = re.compile(r"[及并、]|诸")
# 章节标题式名称（「治牙齿病方」「治众蛇螫人方」）：原书用它给一节几十条单方起标题，不是任何一首方的专名。
# 只靠枚举词（及/并/、/诸）认章节会漏掉这类——2026-09-30 联网核对 59 条含解析残片的条目，12 条是这种合抄，
# 其中 9 条名字里没有枚举词、组成 5–25 味且仍具方名锁定与检索资格（治牙齿病方 25 味 = 十余个牙痛方并成一份）。
# 与枚举词是「或」的关系：命中任一即按章节处理，仍要满足下面的最小味数（小于它的更可能是真单方）。
COLLATED_CHAPTER_HEADING_NAME = re.compile(r"^(?:治|主治|疗|疗治|论治)[^〔（(]{2,30}方$")
COLLATED_CHAPTER_MIN_INGREDIENTS = 8


@lru_cache(maxsize=1)
def governed_disease_and_syndrome_names() -> frozenset[str]:
    """受治理病名/证候名的规范名集合（只取 canonical，不取别名）。

    别名不取：别名里混着「风热外感」这种既像病名又像证候描述的词，
    而真方名里也确实存在与别名同形的（如「感冒清热颗粒」不是裸名、不受影响，
    但收窄到 canonical 才能保证「一个词单独成名时确实是病名」这条判据成立）。
    """
    names: set[str] = set()
    for file_name in ("tcm-disease-lexicon.json", "tcm-syndrome-lexicon.json"):
        payload = read_json(DATA_ROOT / file_name)
        for item in [*payload.get("entries", []), *payload.get("clinicalExtensions", [])]:
            canonical = compact(item.get("canonical"))
            if len(canonical) >= 2:
                names.add(canonical)
    return frozenset(names)


def is_disease_name_masquerading_as_formula(name: str) -> bool:
    """方名字段里存的其实是**病名/证候名**——这样的条目不能拿去命名医生的处方。

    实测：「痰饮」《时方妙用》，组成 陈皮、半夏、茯苓、甘草——那是二陈汤，
    方名字段存的是它所在章节的病名。它只有 4 味且与二陈汤组成完全相同，
    于是在命名层与二陈汤等重叠度竞争，医生可能看到「候选方：痰饮」。
    与章节伪方是同一类抽取错位，只是错的是**方名**这一栏而不是组成那一栏。

    判据要求**整名逐字等于**受治理病名/证候规范名：
    「痰饮」命中；「痰饮丸」「二陈汤」「感冒清热颗粒」这类带剂型或修饰的一律不命中。
    """
    return compact(name) in governed_disease_and_syndrome_names()


def is_collated_chapter_entry(name: str, ingredients: list[object]) -> bool:
    if FORMULA_DOSAGE_FORM_SUFFIX.search(name or ""):
        return False
    if not (name or "").endswith("方"):
        return False
    if not (COLLATED_CHAPTER_ENUMERATION.search(name) or COLLATED_CHAPTER_HEADING_NAME.match(name)):
        return False
    return len(ingredients or []) >= COLLATED_CHAPTER_MIN_INGREDIENTS


def linked_ingredients(
    ingredients: list[object],
    resolution_index: dict[str, dict[str, Any]],
    formula_name: str = "",
    identity_adjudications: dict[tuple[str, str], dict[str, str]] | None = None,
) -> list[dict[str, Any]]:
    result = []
    for value in ingredients:
        raw_name = compact(value)
        # 按方裁定优先：只替换**本方**的这一味，全局归一不动。
        adjudication = (identity_adjudications or {}).get((formula_name, raw_name))
        lookup_name = adjudication["resolvedIngredient"] if adjudication else raw_name
        resolution = resolution_index.get(lookup_name)
        # 单字残片一律按歧义处理，绝不自动落到某味真药上——实测放开的后果是
        # 豉→淡豆豉、草→甘草、本→藁本、芎→川芎，四味被静默解析并配上数值剂量区间。
        # 与运行时 resolveGovernedTcmHerbIdentity 的同名判据同集。
        if resolution and is_identity_indeterminate_herb_name(raw_name):
            resolution = None
        if not resolution:
            result.append({"rawName": raw_name, "canonicalName": None, "linkageStatus": "unmapped"})
        else:
            result.append({
                "rawName": raw_name,
                **({"adjudicatedIngredient": adjudication["resolvedIngredient"],
                    "adjudicationEvidence": adjudication["evidence"],
                    "adjudicationBasis": adjudication["basis"]} if adjudication else {}),
                "canonicalName": resolution.get("canonicalName"),
                **({"doseCanonicalName": resolution["doseCanonicalName"]} if resolution.get("doseCanonicalName") else {}),
                "linkageStatus": resolution["status"],
                "autoResolvable": bool(resolution.get("autoResolvable")),
                **({"preparation": resolution["preparation"]} if resolution.get("preparation") else {}),
                **({"medicinalPart": resolution["medicinalPart"]} if resolution.get("medicinalPart") else {}),
                **({"candidates": resolution["candidates"]} if resolution.get("candidates") else {}),
            })
    return result


# 只有药典背书的剂量边界才能授权自动配剂量。
# KB 里的数值边界有两类依据：药典条目（`中华人民共和国药典：2020年版．一部` /
# `中国药典2020一部【用法与用量】…`），以及「常用药典用量/调剂规范待人工复核」
# 「高置信中药饮片剂量校准层」「甲方反馈补充」这类**尚未复核**的推定值。
# 后者是给药师看的参考，不是可以拿来自动开方的口径。
PHARMACOPOEIA_DOSE_BASIS = re.compile(r"中华人民共和国药典|中国药典2020一部")
DECOCTION_ROUTE = re.compile(r"煎服|汤剂|另煎|另炖")
PILL_POWDER_ROUTE = re.compile(r"丸散|丸剂|胶囊")


def pharmacopoeia_forbids_internal_decoction(herb: dict[str, Any]) -> bool:
    """True when the pharmacopoeia enumerates this herb's routes and none of them is a decoction.

    本函数名叫 `numeric_decoction_dose_names`——煎剂——但它此前从不检查药典是否允许煎服。
    KB 里 44 味药的药典分途径条目**只有丸散/外用、没有煎服**，却照样拿到了煎剂配剂量许可：
    马钱子、巴豆霜、斑蝥、蟾酥、雄黄、朱砂、轻粉、洋金花、闹羊花、甘遂、红大戟、麝香、牛黄…
    实测 155 首可编译剂量的方含这类药材，其中 18 首方名/剂型明确是汤剂——
    升麻鳖甲汤[雄黄]、散瘀和伤汤[马钱子]、硫黄汤[硫黄]、十枣汤/大陷胸汤/甘遂半夏汤[甘遂]。
    十枣汤尤其典型：其经典用法本就是甘遂/大戟/芫花**研末、枣汤送服**，三药根本不入煎。

    判据只用**药典自己列的途径**，不做推断：
    · 药典分途径条目存在，且其中有丸散/胶囊、却没有任何煎服项 ⇒ 药典不认煎服，排除；
    · 根本没有分途径条目 ⇒ 药典没说限制，不排除（缺数据不等于证据，与 §12.3 同一原则）；
    · 「高置信中药饮片剂量校准层」给雄黄/朱砂/轻粉凭空补出的「煎服/汤剂」途径**不计入**——
      它未经复核，且与药典同表的「丸散」「有毒且不入汤剂」直接冲突。
    """
    pharmacopoeia_routes = [
        f"{entry.get('routeForm') or ''}{entry.get('method') or ''}"
        for entry in herb.get("entries", [])
        if entry.get("type") == "routeDose"
        and PHARMACOPOEIA_DOSE_BASIS.search(compact(entry.get("basis")) or "")
    ]
    if not pharmacopoeia_routes:
        return False
    if any(DECOCTION_ROUTE.search(route) for route in pharmacopoeia_routes):
        return False
    return any(PILL_POWDER_ROUTE.search(route) for route in pharmacopoeia_routes)


def controlled_toxic_herb_names() -> set[str]:
    """受管制毒性药材：法规身份使系统**结构上无法合规地**替医生开出，故不得自动编制剂量。

    这条门禁按**监管身份**而不是药典毒性标签建模，因为两者回答的不是同一个问题：
    毒性标签回答"这药毒不毒"，回答不了"系统能不能替医生把它开出去"。后者取决于三件
    系统结构上做不到的事——处方权资格核验、专用处方载体、跨处方累积用量。

    最能说明问题的是罂粟壳：它药典剂量 3-6g 完全正常，但《医院中药饮片管理规范》要求
    "每张处方不得超过三日用量，连续使用不得超过七天"——这是**跨处方、跨就诊**的累积约束，
    而剂量编制是单方无状态计算，**原理上算不出来**。给它配一个合规区间内的 3-6g，
    仍然是把一个需要麻醉药品处方权的受限动作默认放行。

    反过来，药典标注"有毒/小毒"但非管制的品种（附子、半夏、苦杏仁、吴茱萸、全蝎…）
    **不在这里阻断**：一刀切会让麻黄汤(苦杏仁)、吴茱萸汤、胶艾汤(艾叶)这类常规经方
    全部不可用，是过防。它们靠药典剂量上下限硬钳制 + 煎法要求 + 特殊人群门禁 +
    处方后审兜底，毒性以审方警示呈现。

    28 目录条目多写作"生"品（生附子/生半夏/生南星…），而药典同名饮片本就是炮制品
    （KB 里"半夏"的 doseText 原文即"内服一般炮制后使用"），两者在 KB 中是独立条目，
    故这里只按表中写明的名字与别名匹配，不做前缀推断——把"附子"当成"生附子"阻断，
    等于误伤 132 首含附片的常规方。
    """
    payload = read_json(CONTROLLED_TOXIC_POLICY)
    names: set[str] = set()
    for entry in payload.get("entries", []):
        if entry.get("policy") != "blocked":
            continue
        for value in [entry.get("herb"), *(entry.get("aliases") or [])]:
            if compact(value):
                names.add(compact(value))
    if not names:
        raise SystemExit(
            "controlled toxic herb policy table is empty; refusing to build a catalog that would "
            "silently authorize narcotic/catalogued-toxic herbs for automatic dose compilation"
        )
    return names


def explicitly_not_blocked_herb_names() -> set[str]:
    """显式不阻断的药典合规炮制饮片（与运行时 clinicianDoseHerbClassUncached 同源），不得被词缀剥离误杀。"""
    payload = read_json(CONTROLLED_TOXIC_POLICY).get("explicitlyNotBlocked") or {}
    names: set[str] = set()
    for key in ("pharmacopoeiaToxicNotControlled", "pharmacopoeiaMildlyToxic"):
        for item in payload.get(key) or []:
            val = compact(item)
            if val:
                names.add(val)
    return names


def deduction_drops_name_bearing_herb(
    formula_name: str,
    deducted_non_variety_links: list[dict[str, Any]],
    resolution_index: dict[str, dict[str, Any]],
) -> bool:
    """若扣除管制/无剂量边界的药味后，会丢失方名自身点到的承载药（必然导致交付期剥为自拟方），则禁止扣除放行。"""
    if not deducted_non_variety_links:
        return False
    stripped = re.sub(
        r"〔[^〕]*〕|（[^）]*）|\([^)]*\)|(?:加减方?|化裁方?|加味方?)$",
        "",
        compact(formula_name),
    )
    if not stripped:
        return False

    def expanded_identities(token: str) -> set[str]:
        out: set[str] = set()
        t = compact(re.sub(r"[（(][^）)]*[）)]", "", token))
        if not t:
            return out
        out.add(t)
        res = resolution_index.get(t)
        if res and res.get("status") != "unique_source_backed":
            if compact(res.get("canonicalName")):
                out.add(compact(res["canonicalName"]))
            for cand in res.get("candidates") or []:
                c = compact(cand)
                if c:
                    out.add(c)
                    cres = resolution_index.get(c)
                    if cres and compact(cres.get("canonicalName")):
                        out.add(compact(cres["canonicalName"]))
        return out

    name_identities: set[str] = set()
    for start in range(len(stripped)):
        for length in range(2, min(5, len(stripped) - start + 1)):
            frag = stripped[start : start + length]
            res = resolution_index.get(frag)
            if not res or res.get("status") == "unique_source_backed":
                continue
            name_identities |= expanded_identities(frag)
    if not name_identities:
        return False

    for link in deducted_non_variety_links:
        link_ids: set[str] = set()
        for field in (link.get("rawName"), link.get("canonicalName"), link.get("doseCanonicalName")):
            if compact(field):
                link_ids |= expanded_identities(compact(field))
        if link_ids & name_identities:
            return True
    return False


def numeric_decoction_dose_names() -> set[str]:
    """Return herbs with a pharmacopoeia-backed numeric internal-decoction boundary in the KB.

    T9 identity resolution alone does not authorize a dose. Keeping this derivation in the T8
    builder makes the catalog flag and the M04 runtime gate share the same concrete requirement.

    依据来源必须是药典条目。此前本函数只看「有没有数字」，不看「数字是哪来的」，于是
    13 首方靠未复核的推定值获得了自动配剂量许可——其中 11 首经由**天南星**，而天南星
    `toxicity=有毒`、`pregnancy_forbidden`、列入高风险监管目录，它那条 3-6g 的依据原文
    就写着「属毒性中药，待人工复核」。给毒性药按未复核值自动配剂量，是典型的把「未知」
    当「无风险」。`commonHerbs` 整表 99 条依据全部未复核，因此整表不再授权（其中 95 味
    另有药典条目背书，不受影响；真正掉出的只有 4 味）。
    """
    knowledge = read_json(TCM_KNOWLEDGE)
    names: set[str] = set()
    for herb in knowledge.get("herbs", []):
        if pharmacopoeia_forbids_internal_decoction(herb):
            continue
        for entry in herb.get("entries", []):
            try:
                minimum = float(entry.get("minG"))
                maximum = float(entry.get("maxG"))
            except (TypeError, ValueError):
                continue
            if minimum <= 0 or maximum < minimum:
                continue
            if not PHARMACOPOEIA_DOSE_BASIS.search(compact(entry.get("basis")) or ""):
                continue
            entry_type = entry.get("type")
            if entry_type in {"dose", "curatedDose"}:
                names.add(compact(herb.get("name")))
            elif entry_type == "routeDose" and re.search(
                DECOCTION_ROUTE,
                f"{entry.get('routeForm') or ''}{entry.get('method') or ''}",
            ):
                names.add(compact(herb.get("name")))
    if not names:
        raise SystemExit(
            "no pharmacopoeia-backed numeric dose boundary found in the runtime KB; "
            "the dose basis vocabulary likely changed — fix this derivation instead of "
            "letting every formula silently lose dose compilation"
        )
    return {name for name in names if name}





def clinician_dose_ingredient_names() -> set[str]:
    """缺法定数值边界、改由医师确定用量的成分（甲方 2026-08-01 决策：降低门禁、审方兜底）。

    这些成分不再阻断整方的剂量可编译性。系统对它们不校验数值边界——本来也没有边界可校验——
    而是在 HIS 载荷里按类别标注核验级别（管制毒性/禁用动物药 → toxic_regulated，
    其余 → unverified_dose），用量由医师确定，并照常提交灵犀审方。

    此前 fail-closed 的代价：1352/2915 的受控方一旦被 M03 锁定，M04 只能返回非剂量结果，
    医生连一张自拟方都拿不到。责任没有消失，只是从「系统替医师定量」明确移交为
    「系统标注 + 医师定量 + 审方复核」。

    与运行时 tcm-knowledge.clinicianDoseHerbClass 共用同一张表，避免目录与运行时判定分叉。
    """
    policy = read_json(CLINICIAN_DOSE_POLICY)
    names: set[str] = set()
    # 管制毒性与法律禁用动物药不参与豁免（监管门槛，非数据缺口）——与运行时
    # tcm-knowledge.isClinicianDoseHerb 的 REGULATORY_BLOCKED_CLASSES 同口径。
    regulatory_blocked = {"controlled_or_toxic", "endangered_or_banned"}
    for group, items in (policy.get("ingredients") or {}).items():
        if group in regulatory_blocked:
            continue
        for item in items:
            compacted = compact(item.get("name"))
            if compacted:
                names.add(compacted)
    return names


def endangered_or_banned_ingredient_names() -> set[str]:
    """依法禁用或限定资质使用的药材；有药典剂量也不得取得自动剂量编译资格。"""
    policy = read_json(CLINICIAN_DOSE_POLICY)
    return {
        compact(item.get("name"))
        for item in ((policy.get("ingredients") or {}).get("endangered_or_banned") or [])
        if compact(item.get("name"))
    }


def controlled_or_toxic_clinician_ingredient_names() -> set[str]:
    """运行时剂量政策补充识别的管制/毒性药名（含炮制变体的基名）。"""
    policy = read_json(CLINICIAN_DOSE_POLICY)
    return {
        compact(item.get("name"))
        for item in ((policy.get("ingredients") or {}).get("controlled_or_toxic") or [])
        if compact(item.get("name"))
    }


CLINICIAN_DOSE_AFFIX = re.compile(
    r"^(?:蜜炙|麸炒|土炒|盐炒|酒炒|醋炒|姜炒|炒|炙|醋|酒|盐|姜|煅|制|生|焦|熟|鲜|明|上|净|真)|(?:炭|霜|片|粉|末|丝|段|块)$"
)


def name_variants(*values: object) -> list[str]:
    """处方用名 → 候选查名。同一味药在古方里写作 生明没药 / 大蓟炭 / 朱砂粉，
    而剂量表与豁免表按规范名收录。两侧任一处漏了剥离，就会出现「构建期说缺剂量、
    运行时查得到」的分叉——实测大蓟炭(药典 5-10g)与生明没药(豁免表已收没药)都栽在这里。
    """
    out: list[str] = []
    for value in values:
        compacted = compact(value)
        if not compacted or compacted in out:
            continue
        out.append(compacted)
        base = CLINICIAN_DOSE_AFFIX.sub("", compacted).strip()
        # 多重前后缀（生明没药 = 生 + 明 + 没药）需要反复剥离到不动点。
        while base and base != compacted:
            if base not in out:
                out.append(base)
            compacted, base = base, CLINICIAN_DOSE_AFFIX.sub("", base).strip()
    return out


def is_identity_indeterminate_herb_name(raw: object) -> bool:
    """药名身份不可判定：单个汉字。与运行时 tcm-herb-identity.isIdentityIndeterminateHerbName 同集。

    现代饮片规范名没有单字的。目录里的单字有两个来源——古籍抽取丢字（源书 GB18030，
    「黄芪」丢字只剩「黄」），以及古文简写（《医方集解》写「桂」）。两者性质相同：
    **从名字判不出是哪味药**。「黄」= 黄芪/黄芩/黄连/大黄，「桂」= 肉桂/桂枝。
    """
    text = compact(raw)
    return len(text) == 1 and bool(re.match(r"[\u4e00-\u9fff]", text))


def is_clinician_dose_name(raw: object, names: set[str]) -> bool:
    """与运行时 clinicianDoseHerbClass 同口径：炮制变体查基名。

    醋没药→没药、煅龙骨→龙骨、朱砂粉→朱砂。炮制不改变「有没有法定剂量边界」，
    不剥离的话变体名查不到基名，会让 71 张方继续阻断而运行时却认为可编译——两侧分叉。

    单字残片不在豁免范围内：豁免的前提是「知道是哪味药、只是没有法定数值边界」，
    残片连是不是药都不知道。这条不是多余的防御——豁免表本身是按「哪些药名卡住了方剂」
    自动汇总的，40 个残片（含「用」「汤」「身」「坯」「绢」这些根本不是药的词）
    因此被收成了合法豁免成分，反过来放行含残片的方。是个自我授权的闭环。
    """
    if is_identity_indeterminate_herb_name(raw):
        return False
    return any(variant in names for variant in name_variants(raw))


def is_variety_forked_link(link: dict[str, Any]) -> bool:
    """身份分叉：知道是一味药，但落不到唯一一个药典规范名上。

    判据取 **canonicalName 为空**，而不是 status=="ambiguous"。两者不等价，差别很要紧：
    · 芍药→[白芍,赤芍]、皂角→[大皂角,猪牙皂]、贯众→[狗脊,绵马贯众]、青木香→[木香,防己]
      —— canonicalName 为空。十八反十九畏、特殊人群门禁、管制毒性排除全按规范名索引，
      这一味对每一道安全检查都是**隐形**的，这才是真正的危险。
    · 白蜜/沙蜜 status 也是 ambiguous，但已解析到「蜂蜜」，规范名在、安全检查看得见。
      把它们一并拦下只会白白挡掉大陷胸丸、猪肤汤这类方，挡不出任何安全收益。

    与运行时 isVarietyForkedHerbIdentity 同一判据，两侧必须一致。
    """
    return compact(link.get("linkageStatus")) == "ambiguous" and not compact(link.get("canonicalName"))


def is_dose_exempt_link(link: dict[str, Any], names: set[str]) -> bool:
    """「由医师确定用量」豁免的**唯一**判据。所有调用点都走这里。

    豁免的前提是「知道是哪味药、只是没有法定数值边界」。两类名字不满足这个前提：
    · 单字残片——连是不是药都不知道（已由 is_clinician_dose_name 拦住）；
    · 歧义属名——知道是药，但不知道是**哪一味**。芍药→白芍/赤芍、皂角→大皂角/猪牙皂、
      贯众→狗脊/绵马贯众、青木香→木香/防己、红豆→红豆蔻/赤小豆。

    实测（2026-08-09 全目录）：117 处歧义链接同时出现在豁免表里，让 93 首方拿到了
    doseCompilationEligible=true。成因与残片那一次完全相同——豁免表是按「哪些药名卡住了
    方剂」自动汇总出来的，歧义属名于是被收成合法豁免成分，反过来放行含歧义味的方，
    是个自我授权的闭环。更要命的是歧义链接 canonicalName 为空：十八反十九畏、
    特殊人群门禁、管制毒性排除全都按规范名索引，这一味对每一道安全检查都是**隐形**的。

    去掉豁免不等于整方作废：歧义味改走「扣除 + 品种由医师指定 + 强制审方」通道
    （见下方 variety_undetermined_ingredients），与毒性/无边界味同一个既有模式。
    """
    if is_variety_forked_link(link):
        return False
    return is_clinician_dose_name(link.get("rawName"), names)


# ── 给药途径闸：外用方不得进入内服候选池 ────────────────────────────────────────
# 判据只取**明确写出给药途径**的词，不取创面处置目标词（生肌/收口/去腐/敛疮）。
# 两者性质不同：途径词说明「怎么给药」，创面词只说明「治什么」。
# 四妙汤「溃后排脓去瘀、生肌长肉、气血内虚」、托里黄汤「人参黄芪补气固卫」、
# 山豆根汤「噙之咽下即愈」都是正经的**内服**托里生肌方，按创面词一刀切会把它们误伤。
#
# 立这道闸的原因是一处**已经上线**的 fail-open（本机全量实测，非推断）：
# 裁定表 983 行里有 34 行主治写明外用途径，20 行可编译数值剂量，6 行含管制毒性药；
# 更要命的是其中几首是所在证候池的**唯一成员**——
#   剪草散（含巴豆的顽癣外用散）→「湿毒蕴肤」池仅 1 首
#   木瓜酒（外敷治香港脚）→「风湿入络」池仅 1 首
#   伤风腿疼方（外用熏洗）→「风寒阻络」池仅 1 首
#   咽肿喉闭外治方（名字即外治方，外敷涌泉）→「寒凝阳虚」「肾阳不足」
# 医生走到这些证，拿到的唯一候选就是一张外用膏散，而且配得出剂量。
#
# syndromeTags 非空不只是「允许锁定」：tcm-formula-indications 从 syndromeToFormulaIds 反查候选，
# 标签就是把该方注入该证候候选池的门票。目录里 dosageForm 只有 616 条非空、且是剂型不是途径，
# 上述最坏用例全为 null，运行时没有任何一处能把外用方挡回内服池——标签是唯一的门。
EXTERNAL_ROUTE_MARKERS = (
    "外敷", "外用", "外贴", "外涂", "外擦", "外洗", "点眼", "洗眼", "吹喉", "吹之",
    "塞耳", "掺药", "贴敷", "熏洗", "敷之", "涂之", "搽此", "围敷", "膏贴", "灸疮", "点痣",
)
# 源书自述不作辨证：原文明说「不问虚实/通治/悉主之」，给它勾一个主证就是替原文表态。
NO_DIFFERENTIATION_MARKERS = (
    "不问", "无问", "不拘", "不论虚实", "悉主之", "皆可服", "一切风疾", "无所不治",
    "通治", "随症加减", "随证加减", "未详述", "原文未明确", "原文缺失", "主治未明确",
)


def syndrome_tag_route_rejection(indication_text: str) -> str:
    """人工裁定的证候标签为何不该被接受。空串 = 可接受。

    与候选生成器（build-formula-syndrome-tag-candidates.mjs）的关系：那边是**弃权**启发式，
    宁可多弃权（它还收创面词），代价只是少自动建议一条；这里是**硬拒**，宁可窄，
    因为过度拒收会把合法的内服托里方从医生手里拿走。两处判据不同宽度是有意的。
    """
    text = compact(indication_text)
    if not text:
        return ""
    for marker in EXTERNAL_ROUTE_MARKERS:
        if marker in text:
            return f"external_route:{marker}"
    for marker in NO_DIFFERENTIATION_MARKERS:
        if marker in text:
            return f"source_declines_differentiation:{marker}"
    return ""


def load_syndrome_tag_adjudications(governed_formula_names: set[str]) -> dict[str, list[str]]:
    """Load human-adjudicated formula->syndrome tags, rejecting anything that cannot be proven.

    Every check below is fail-closed on purpose. A wrong tag does not degrade retrieval, it makes a
    formula lockable for the wrong syndrome — the model can then hand the doctor a named prescription
    justified by a syndrome the source text never supported. Cheap to reject at build time,
    expensive to find in the clinic.
    """
    payload = read_json(SYNDROME_TAG_ADJUDICATIONS)
    entries = payload.get("entries", [])
    if len(entries) < SYNDROME_TAG_ADJUDICATION_FLOOR:
        raise SystemExit(
            "T8 syndrome tag adjudication table must contain at least "
            f"{SYNDROME_TAG_ADJUDICATION_FLOOR} rows; found {len(entries)}"
        )

    lexicon = read_json(DATA_ROOT / "tcm-syndrome-lexicon.json")
    canonical_by_id = {
        entry["id"]: compact(entry.get("canonical"))
        for entry in [*lexicon.get("entries", []), *lexicon.get("clinicalExtensions", [])]
        if entry.get("id")
    }
    canonical_by_token, alias_candidates_by_token = syndrome_resolution_maps()

    tags_by_formula: dict[str, list[str]] = {}
    for entry in entries:
        name = compact(entry.get("name"))
        if name in tags_by_formula:
            raise SystemExit(f"T8 syndrome tag adjudication has duplicate formula row: {name}")
        if name not in governed_formula_names:
            raise SystemExit(
                f"T8 syndrome tag adjudication references formula outside governed source universe: {name}"
            )
        tag_ids = [compact(value) for value in entry.get("syndromeTagIds") or []]
        tag_names = [compact(value) for value in entry.get("syndromeNames") or []]
        if not tag_ids:
            raise SystemExit(f"T8 syndrome tag adjudication row has no syndrome tag: {name}")
        if len(tag_ids) != len(tag_names):
            raise SystemExit(
                f"T8 syndrome tag adjudication row must carry one syndrome name per id: {name}"
            )
        for tag_id, tag_name in zip(tag_ids, tag_names):
            if tag_id not in canonical_by_id:
                raise SystemExit(f"T8 syndrome tag adjudication has unknown governed syndrome id: {name}->{tag_id}")
            # The human-readable name must resolve back to the same id through the runtime resolver.
            # This is what catches a transposed or copy-pasted row, where the id is individually
            # valid but belongs to a different syndrome than the adjudicator actually decided.
            resolved = resolve_syndrome_id(tag_name, canonical_by_token, alias_candidates_by_token)
            if resolved != tag_id:
                raise SystemExit(
                    "T8 syndrome tag adjudication name/id disagree: "
                    f"{name}->{tag_name} resolves to {resolved or 'nothing'}, row claims {tag_id} "
                    f"({canonical_by_id[tag_id]})"
                )
        if not compact(entry.get("basis")):
            raise SystemExit(f"T8 syndrome tag adjudication row lacks an adjudication basis: {name}")
        tags_by_formula[name] = list(dict.fromkeys(tag_ids))
    return tags_by_formula


# 派生概念 id 的前缀。用哈希而不是英文 slug：词族名是中文，任何「中文→英文 id」的对照
# 都是新手写词表，正是 test:clinical-vocabulary 要终结的东西。哈希由词族内容决定，
# 词族不变则 id 不变，可作为测试与索引的稳定键。
SYMPTOM_AXIS_CONCEPT_PREFIX = "symptom_axis_"
# 检索概念覆盖率闸门。降低=召回维度退化，必须显式改这两个常量并说明理由。
RETRIEVAL_CONCEPT_FLOOR = 39 + 31  # 人工受治理 39 条 + 词族派生 31 条
# 2026-08-09：1100 → 1093。下调 7 是**有意的覆盖率下降**，不是退化——
# 中医师逐条核定 109 条同名异方后判否 9 条（组成截断/漏味/方名错位/复合条目未拆），
# 这 9 条整条剔除，其中 7 条带症状标注。剔除的是缺陷数据：例如 春泽汤漏桂枝、
# 资生丸 18 味只剩 4 味、疟丹挂错方（错挂的那份含巴豆），而它们 8/9 可剂量编译。
# 留着比少 7 条覆盖危险得多。核定明细见 tcm-formula-name-composition-adjudications.source.json。
SYMPTOM_TAGGED_FORMULA_FLOOR = 1093
# 词族派生概念的权重。人工表用 1（泛症状）/2（特异症状）——那是逐条裁定过鉴别力的；
# 派生条目没有经过这一步，治理层级更低，因此一律取人工表的**下**档 1，不按
# chiefComplaintAnchor 升到 2。
# 三档实测（686 例现代医案，金标准方在目录内）：
#   0.5（压到单条不足以独立准入） recall@8=107 @20=155 @50=208
#   1（本选择）                   recall@8=109 @20=155 @50=208
#   2（主症族升档）               recall@8=109 @20=155 @50=208
# 权重不是本层的敏感参数（候选分由主治词路的 3–48 分主导，概念项 1–2×focus 量级小得多），
# 三档 @20/@50 完全一致。既然测不出差异，就按治理层级取低档，而不是按测点挑。
DERIVED_CONCEPT_WEIGHT = 1


def build_retrieval_concepts() -> list[dict[str, Any]]:
    """把受治理症状词族表合成进检索概念表，并把生成物写回 FORMULA_RETRIEVAL_CONCEPTS。

    为什么需要这一步：概念表原本是 39 条人工正则，是**唯一**的症状召回词汇来源，于是
    2937 首受治理方里只有 906 首（30.8%）能拿到 symptomTags，益气聪明汤这类方的 symptomTags
    恒为空数组，症状路对它们等于不存在。而项目里**已经有**一张受治理的症状词族表
    （tcm-symptom-axis-map.source.json，69 族，证候词表轴值域校验过，
    已被 tcm-syndrome-hypothesis / tcm-chief-complaint-anchor 消费）——腰痛、耳鸣、咽痛、
    呃逆、畏寒肢冷这些门诊常见词全在里面，只是从没接进召回概念。

    合成规则全部是确定性推导，不新增任何一个中文词：
      · 词族与既有概念**已有交集**（族内任一词能被该概念的 patientPattern/indicationPattern
        命中）⇒ 把该族全部同义词并进这条概念的两个模式，概念数不变、召回口径变宽；
      · 词族与所有既有概念**无交集** ⇒ 派生一条新概念，模式即该族同义词的字面并集，
        权重取自数据本身（chiefComplaintAnchor 主症族=2，伴随症状族=1），与人工表同量级。

    这不是词表扩写，是同一批受治理词汇在第二个消费点上的复用；词族表改了这里自动跟随。
    """
    curated_payload = read_json(FORMULA_RETRIEVAL_CONCEPTS_SOURCE)
    curated = curated_payload.get("entries", [])
    families = read_json(SYMPTOM_AXIS_MAP).get("entries", [])
    if not curated or not families:
        raise SystemExit("T8 retrieval concepts: curated source or symptom axis map is empty")

    def family_terms(family: dict[str, Any]) -> list[str]:
        # 长词在前：正则交替按顺序取首个匹配，短词在前会把「头痛不适」只匹到「头痛」。
        # 对命中集合无影响（只影响捕获长度），但保持与词族表一致的可读顺序更利于排错。
        return sorted({compact(term) for term in family.get("terms", []) if compact(term)}, key=lambda t: (-len(t), t))

    linked_terms: dict[str, set[str]] = {entry["id"]: set() for entry in curated}
    derived: list[dict[str, Any]] = []
    for family in families:
        terms = family_terms(family)
        if not terms:
            continue
        matched = [
            entry for entry in curated
            if any(
                re.search(entry["patientPattern"], term) or re.search(entry["indicationPattern"], term)
                for term in terms
            )
        ]
        if matched:
            for entry in matched:
                linked_terms[entry["id"]].update(terms)
            continue
        derived.append({
            "id": SYMPTOM_AXIS_CONCEPT_PREFIX + hashlib.sha256("\0".join(terms).encode()).hexdigest()[:10],
            "key": terms[0],
            "patientPattern": "|".join(re.escape(term) for term in terms),
            "indicationPattern": "|".join(re.escape(term) for term in terms),
            "weight": DERIVED_CONCEPT_WEIGHT,
            "origin": "derived_symptom_axis_family",
            "derivedFromTerms": terms,
        })

    entries: list[dict[str, Any]] = []
    for entry in curated:
        extra = sorted(
            (term for term in linked_terms[entry["id"]]
             if not re.search(entry["patientPattern"], term) or not re.search(entry["indicationPattern"], term)),
            key=lambda t: (-len(t), t),
        )
        widened = [re.escape(term) for term in extra]
        entries.append({
            **entry,
            "patientPattern": "|".join([entry["patientPattern"], *widened]) if widened else entry["patientPattern"],
            "indicationPattern": "|".join([entry["indicationPattern"], *widened]) if widened else entry["indicationPattern"],
            "origin": "curated_widened_by_symptom_axis_family" if widened else "curated",
            **({"derivedFromTerms": extra} if extra else {}),
        })
    entries.extend(sorted(derived, key=lambda item: item["id"]))
    for entry in entries:
        # 生成物必须自身可编译：一条坏正则会让运行时 new RegExp 抛错、整个召回层挂掉。
        re.compile(entry["patientPattern"])
        re.compile(entry["indicationPattern"])
    if len(entries) < RETRIEVAL_CONCEPT_FLOOR:
        raise SystemExit(
            f"T8 retrieval concepts regressed: {len(entries)} < floor {RETRIEVAL_CONCEPT_FLOOR}"
        )
    write_json(FORMULA_RETRIEVAL_CONCEPTS, {
        "schemaVersion": "tcm-formula-retrieval-concepts-v3",
        "governanceTable": "T8",
        "generated": True,
        "policy": curated_payload.get("policy", ""),
        "note": "生成物：受治理人工概念表 + 受治理症状词族表的确定性合成。请改两个来源文件，不要手改本文件。",
        "sources": [
            {"file": FORMULA_RETRIEVAL_CONCEPTS_SOURCE.name, "sha256": sha256(FORMULA_RETRIEVAL_CONCEPTS_SOURCE)},
            {"file": SYMPTOM_AXIS_MAP.name, "sha256": sha256(SYMPTOM_AXIS_MAP)},
        ],
        "summary": {
            "curatedCount": len(curated),
            "symptomAxisFamilyCount": len(families),
            "widenedCuratedCount": sum(1 for item in entries if item.get("origin") == "curated_widened_by_symptom_axis_family"),
            "derivedCount": len(derived),
            "conceptCount": len(entries),
        },
        "entries": entries,
    })
    return entries



def fill_textbook_functions(entries: list[dict[str, Any]]) -> int:
    """
    目录功效补全（2026-09-28）。2,969 首里只有 545 首（深圳方剂标准那批）带 functions，其余为空——
    运行期「信任模型选方」与系统自锁的治法对齐判据（formulaTherapyAlignedWithSigned）对功效为空的方一律
    默认对齐，只能退而用证候标注做反证：完带汤、茵陈蒿汤这类名医常用方因证候标注不全被剥掉，
    达原饮这类方也会被自锁到胃痛病例上。这里用《方剂学》规划教材的【功用】补空（只补空，已有的不动）。

    同名不等于同方：只有下列之一成立才补——
      ① 教材出处书名出现在目录出处里（或反之）；
      ② 目录组成至少 60% 的药味（且不少于 2 味）出现在教材【组成】原文里。
    每条补上的功效都记来源（functionsSource），便于复核与回滚。
    """
    if not TEXTBOOK_FUNCTIONS.exists():
        return 0
    textbook = json.loads(TEXTBOOK_FUNCTIONS.read_text(encoding="utf-8")).get("entries", [])
    by_name: dict[str, list[dict[str, Any]]] = {}
    for row in textbook:
        for key in {compact(row.get("name")), *[compact(alias) for alias in row.get("aliases") or []]}:
            if key:
                by_name.setdefault(key, []).append(row)
    filled = 0
    for entry in entries:
        if entry.get("functions"):
            continue
        keys = {compact(entry.get("name")), *[compact(alias) for alias in entry.get("aliases") or []]}
        candidates = [row for key in keys if key for row in by_name.get(key, [])]
        if not candidates:
            continue
        entry_source = compact(entry.get("source"))
        chosen = None
        match_kind = ""
        for row in candidates:
            book = compact(row.get("source")).strip("《》")
            if book and (book in entry_source or (entry_source.strip("《》。") and entry_source.strip("《》。") in book)):
                chosen, match_kind = row, "source_book"
                break
        if chosen is None:
            ingredients = [compact(name) for name in entry.get("ingredients") or [] if compact(name)]
            for row in candidates:
                composition = compact(row.get("composition"))
                present = sum(1 for name in ingredients if name and name in composition)
                if len(ingredients) >= 2 and present >= 2 and present / len(ingredients) >= 0.6:
                    chosen, match_kind = row, "composition_overlap"
                    break
        if chosen is None:
            continue
        entry["functions"] = list(chosen["functions"])
        entry["functionsSource"] = {
            "work": "《方剂学》规划教材",
            "textbookSource": chosen.get("source"),
            "textbookKind": chosen.get("kind"),
            "match": match_kind,
        }
        filled += 1
    if CURATED_FUNCTIONS.exists():
        curated = json.loads(CURATED_FUNCTIONS.read_text(encoding="utf-8")).get("rows", [])
        by_key = {(compact(row.get("name")), compact(row.get("source"))): row for row in curated}
        for entry in entries:
            if entry.get("functions"):
                continue
            row = by_key.get((compact(entry.get("name")), compact(entry.get("source"))))
            if not row or not row.get("functions"):
                continue
            entry["functions"] = list(row["functions"])
            entry["functionsSource"] = {
                "work": "联网核对（《中医方剂大辞典》/《方剂学》教材转载等）",
                "reference": row.get("reference"),
                "compositionCheck": row.get("compositionCheck"),
                "match": "curated_row",
            }
            filled += 1
    return filled

def build_formula_catalog(
    resolution_index: dict[str, dict[str, Any]],
    numeric_dose_names: set[str],
) -> dict[str, Any]:
    controlled_toxic_names = controlled_toxic_herb_names()
    source = read_json(FORMULA_SOURCE)
    indication_source = read_json(FORMULA_INDICATIONS)
    verified = read_json(VERIFIED_FORMULAS).get("entries", {})
    standard_payload = read_json(FORMULA_STANDARD_SOURCE)
    standard_rows = standard_payload.get("entries", [])
    indications_by_name = {entry["name"]: entry for entry in indication_source.get("entries", [])}
    syndrome_terms = lexicon_terms("tcm-syndrome-lexicon.json")
    nature_terms = lexicon_terms("tcm-nature-lexicon.json")
    location_terms = lexicon_terms("tcm-location-lexicon.json")
    retrieval_concepts = read_json(FORMULA_RETRIEVAL_CONCEPTS).get("entries", [])
    high_frequency_relation_source = read_json(HIGH_FREQUENCY_SYNDROME_FORMULA_RELATIONS)
    high_frequency_relations = high_frequency_relation_source.get("entries", [])
    syndrome_canonical_by_token, syndrome_alias_candidates_by_token = syndrome_resolution_maps()

    # The curated relation table is allowed to grow, never to silently shrink: a dropped row would
    # quietly remove a governed syndrome from formula recall. Keep the floor at the 41-row baseline
    # and let every downstream count derive from the actual source length.
    if len(high_frequency_relations) < HIGH_FREQUENCY_RELATION_FLOOR:
        raise SystemExit(
            "T8 high-frequency relation source must contain at least "
            f"{HIGH_FREQUENCY_RELATION_FLOOR} syndrome rows; found {len(high_frequency_relations)}"
        )
    curated_relations_by_formula: defaultdict[str, list[dict[str, Any]]] = defaultdict(list)
    governed_formula_names = {
        compact(name)
        for name in [
            *source.get("officialClassicFormulas", {}).keys(),
            *verified.keys(),
            *(item.get("name") for item in standard_rows),
            # 同名异方具名变体也是受控源域的一部分(ADJ-HOMONYM-20260725):变体在三个来源层之外,
            # 裁定表引用变体名时若不纳入源域,会被「outside governed source universe」误杀。
            *((pair.get("variant") or {}).get("name") for pair in read_json(HOMONYM_VARIANTS).get("entries", [])),
        ]
        if name and compact(name)
    }
    adjudicated_tags_by_formula = load_syndrome_tag_adjudications(governed_formula_names)
    identity_adjudications = load_ingredient_identity_adjudications(resolution_index)
    variety_branches = load_variety_branches()
    name_composition_mismatches = load_name_composition_mismatches()
    name_composition_actions = load_name_composition_actions()
    collation = load_catalog_collation()
    catalog_removals = resolve_catalog_removals(
        name_composition_actions, name_composition_mismatches, collation["removals"]
    )

    resolved_high_frequency_syndrome_ids: set[str] = set()
    resolved_high_frequency_relations: list[dict[str, Any]] = []
    for relation in high_frequency_relations:
        syndrome_name = compact(relation.get("syndrome"))
        syndrome_id = resolve_syndrome_id(
            syndrome_name,
            syndrome_canonical_by_token,
            syndrome_alias_candidates_by_token,
        )
        if not syndrome_id:
            raise SystemExit(f"T8 high-frequency relation has unknown governed syndrome: {syndrome_name}")
        resolved_high_frequency_syndrome_ids.add(syndrome_id)
        formulas = relation.get("formulas") or []
        if not formulas:
            raise SystemExit(f"T8 high-frequency relation has no formula candidates: {syndrome_name}")
        for formula_relation in formulas:
            formula_name = compact(formula_relation.get("name"))
            if formula_name not in governed_formula_names:
                raise SystemExit(
                    f"T8 high-frequency relation references formula outside governed source universe: "
                    f"{syndrome_name}->{formula_name}"
                )
            therapy_terms = list(dict.fromkeys(
                compact(value) for value in formula_relation.get("therapyTerms", []) if compact(value)
            ))
            if not therapy_terms:
                raise SystemExit(f"T8 high-frequency relation lacks therapy terms: {syndrome_name}->{formula_name}")
            curated_relations_by_formula[formula_name].append({
                "syndromeId": syndrome_id,
                "syndrome": syndrome_name,
                "fit": formula_relation.get("fit") or "primary",
                "therapyTerms": therapy_terms,
                **(
                    {"discriminator": compact(formula_relation.get("discriminator"))}
                    if compact(formula_relation.get("discriminator"))
                    else {}
                ),
                "sourceRefs": list(dict.fromkeys([
                    *high_frequency_relation_source.get("sourceRefs", []),
                    "SRC-PROJECT-CLINICAL-ADJUDICATION-20260722",
                ])),
            })
        resolved_high_frequency_relations.append({
            "syndrome": syndrome_name,
            "syndromeId": syndrome_id,
            "formulaNames": [compact(item.get("name")) for item in formulas],
        })
    if len(resolved_high_frequency_syndrome_ids) != len(high_frequency_relations):
        raise SystemExit(
            "T8 high-frequency relation source must resolve to one distinct governed syndrome ID per "
            f"row; rows={len(high_frequency_relations)}, "
            f"resolved={len(resolved_high_frequency_syndrome_ids)}"
        )

    governed: dict[str, dict[str, Any]] = {}
    for name, item in source.get("officialClassicFormulas", {}).items():
        governed[name] = {
            "name": name,
            "aliases": [],
            "source": compact(item.get("source")),
            "sourceOriginal": compact(item.get("sourceOriginal")),
            "prescriptionOriginal": compact(item.get("prescription")),
            "ingredients": item.get("ingredients") or [],
            "dosageForm": compact(item.get("dosageForm")) or None,
            "sourceClass": "official_classic_catalog",
            "sourceCatalog": compact(item.get("catalogBatch")),
            "verification": [{
                "title": "国家古代经典名方目录本地构建记录",
                "url": f"urn:tcm-cdss:official-classic-formula:{name}",
            }],
        }
    for name, item in verified.items():
        governed[name] = {
            "name": name,
            "aliases": item.get("aliases") or [],
            "source": compact(item.get("source")),
            "sourceOriginal": None,
            "prescriptionOriginal": None,
            "ingredients": item.get("ingredients") or [],
            "dosageForm": None,
            "sourceClass": "verified_reference_catalog",
            "sourceCatalog": "project_verified_supplement",
            "verification": item.get("verification") or [],
            "curatedSyndromeTags": item.get("curatedSyndromeTags") or [],
        }

    governed_identity_keys = {formula_identity_key(name) for name in governed}

    standard_by_name = {compact(item["name"]): item for item in standard_rows}
    # 优先级必须**从高频证候关系表自己派生**，不能只靠一份手写名单。
    # 手写名单会漂移：目录到达 FORMULA_CATALOG_TARGET 上限后，未列名的标准方会被截断挤出，
    # 而关系表里恰好依赖它们时构建才 fail-closed 报错——实测温病批入库时就撞上了
    # 心肾阳虚->真武汤/济生肾气丸、脾肾阳虚->真武汤/四神丸，这三首都不在手写名单里。
    # 关系表已经声明了「哪些方必须可达」，目录构建照它执行即可，不需要第二份平行清单去同步。
    relation_required_names = [
        compact(formula_relation.get("name"))
        for relation in high_frequency_relations
        for formula_relation in (relation.get("formulas") or [])
        if compact(formula_relation.get("name"))
    ]
    prioritized_names = list(dict.fromkeys([*relation_required_names, *HIGH_FREQUENCY_FORMULA_PRIORITY]))
    prioritized_standard_rows = [
        standard_by_name[name]
        for name in prioritized_names
        if name in standard_by_name
    ]
    prioritized_codes = {item["code"] for item in prioritized_standard_rows}
    malformed_standard_rows: list[str] = []
    for standard_item in [*prioritized_standard_rows, *[item for item in standard_rows if item["code"] not in prioritized_codes]]:
        if len(governed) >= FORMULA_CATALOG_TARGET:
            break
        # PDF 第 85 页有 4 行被解析成整体错位一列：name 存的是编码、source 存的才是方名、
        # ingredients 存的是出处书名、functions 存的是未切分的连写药串。
        # 后果是目录里出现方名为「0602010025」、组成为「《医方集解》」的条目，且 identityLockEligible=true——
        # 医生可能看到「候选方：0602010025」，组成是一本书。
        # 不做自动纠偏：药串无分隔符，按 T9 最长匹配切分实测只有 2/4 能切干净（熟大黄、海带不在词表），
        # 猜出来的组成会直接变成处方。整行拒收，记入复核队列等回源重录。
        if compact(standard_item.get("name")) == compact(standard_item.get("code")):
            malformed_standard_rows.append(compact(standard_item.get("code")))
            continue
        source_name = compact(standard_item["name"])
        name = "加味逍遥散（《审视瑶函》暴盲方）" if source_name == "加味逍遥散" else source_name
        identity_key = formula_identity_key(name)
        if name in governed or identity_key in governed_identity_keys:
            continue
        item = {**standard_item, **FORMULA_STANDARD_OVERRIDES.get(source_name, {}), **FORMULA_STANDARD_SOURCE_CORRECTIONS.get(source_name, {})}
        aliases = []
        alias_resolution = None
        if source_name == "麻黄杏仁甘草石膏汤":
            aliases.append("麻杏石甘汤")
        if source_name == "丹栀逍遥散":
            aliases.append("加味逍遥散")
            alias_resolution = "门诊未注明眼科暴盲语境时，加味逍遥散归入丹栀逍遥散；明确《审视瑶函》或暴盲方时转入具名变体。"
        if source_name == "加味逍遥散":
            aliases.extend(["审视瑶函加味逍遥散", "暴盲加味逍遥散"])
        governed[name] = {
            "name": name,
            "aliases": aliases,
            **({"aliasResolutionRule": alias_resolution} if alias_resolution else {}),
            "sourceName": source_name,
            "source": item["source"],
            "sourceOriginal": item["source"],
            "prescriptionOriginal": None,
            "ingredients": item["ingredients"],
            "dosageForm": "丸剂" if name.endswith("丸") else "散剂" if name.endswith("散") else "汤剂" if name.endswith("汤") else None,
            "sourceClass": "official_local_formula_standard",
            "sourceCatalog": "SZJG/T 38.2-2011",
            "standardCode": item["code"],
            "functions": item["functions"],
            "standardIndications": item["indications"],
            "verification": [{
                "title": "深圳市中药方剂编码规则配套内容表",
                "url": FORMULA_STANDARD_URL,
                "sourceRef": "SRC-SZJG-TCM-FORMULA-2011",
                "sourcePage": standard_item.get("sourcePage"),
            }],
        }
        governed_identity_keys.add(identity_key)

    # 同名异方变体通道(ADJ-HOMONYM-20260725):历史并存的不同方,两版并存为不同身份。
    # 基线条目身份不变(可带裁定级基线换版);变体以「方名（《出处》氏/特征）」具名入库。
    # 全部校验 fail-closed:基线必须在册、变体身份不得碰撞、变体组成必须与基线不同——
    # 同名同组成的「变体」是数据缺陷,不是同名异方。
    homonym_payload = read_json(HOMONYM_VARIANTS)
    for pair in homonym_payload.get("entries", []):
        baseline_name = compact(pair.get("baselineName"))
        if baseline_name not in governed:
            raise SystemExit(f"T8 homonym variant baseline missing from catalog: {baseline_name}")
        base_entry = governed[baseline_name]
        override = pair.get("baselineOverride")
        if override:
            # 基线换版是裁定级改动:裁定说明与出处进 verification 留痕,不许静默覆盖。
            base_entry["ingredients"] = override.get("ingredients") or base_entry["ingredients"]
            base_entry["source"] = compact(override.get("source")) or base_entry["source"]
            base_entry["adjudicatedIndications"] = override.get("indications") or []
            base_entry.setdefault("verification", []).append({
                "title": f"同名异方裁定基线换版:{compact(override.get('note'))}",
                "url": f"urn:tcm-cdss:adjudication:{homonym_payload.get('adjudicationRef')}:{baseline_name}",
                "sourceRef": homonym_payload.get("adjudicationRef"),
            })
        variant = pair.get("variant") or {}
        vname = compact(variant.get("name"))
        vkey = formula_identity_key(vname)
        if not vname or baseline_name not in vname:
            raise SystemExit(f"T8 homonym variant name must carry the baseline name: {vname}")
        if vkey in governed_identity_keys:
            raise SystemExit(f"T8 homonym variant identity collides with an existing entry: {vname}")
        v_ingredients = variant.get("ingredients") or []
        if sorted(v_ingredients) == sorted(base_entry.get("ingredients") or []):
            raise SystemExit(f"T8 homonym variant composition identical to baseline: {vname}")
        governed[vname] = {
            "name": vname,
            "aliases": variant.get("aliases") or [],
            **({"aliasResolutionRule": variant.get("aliasResolutionRule")} if variant.get("aliasResolutionRule") else {}),
            "source": compact(variant.get("source")),
            "sourceOriginal": compact(variant.get("source")),
            "prescriptionOriginal": None,
            "ingredients": v_ingredients,
            "dosageForm": None,
            "sourceClass": "verified_reference_catalog",
            "sourceCatalog": "adjudicated_homonym_variant",
            "adjudicatedIndications": variant.get("indications") or [],
            "verification": [{
                "title": f"同名异方裁定变体;基线「{baseline_name}」维持教材正选,本版按出处独立成身份",
                "url": f"urn:tcm-cdss:adjudication:{homonym_payload.get('adjudicationRef')}:{vname}",
                "sourceRef": homonym_payload.get("adjudicationRef"),
            }],
            "curatedSyndromeTags": [],
        }
        governed_identity_keys.add(vkey)

    # 目录条目级校勘通道(ADJ-COLLATION-20260809)：新增 / 组成重录。
    # 删除走 catalog_removals（与甲方核定表、机器裁定汇合在 resolve_catalog_removals 一处）。
    lineage_batches = {"ADJ-LINEAGE-20261206", "ADJ-LINEAGE-20261206-CATALOG", "ADJ-LINEAGE-20261206-K3", "ADJ-LINEAGE-20261208"}
    for collated in collation["additions"]:
        cname = collated["name"]
        ckey = formula_identity_key(cname)
        if cname in governed or ckey in governed_identity_keys:
            raise SystemExit(f"T8 catalog collation addition collides with an existing entry: {cname}")
        governed[cname] = {
            "name": cname,
            **({"scope": "lineage"} if collated.get("adjudicationRef") in lineage_batches else {}),
            "aliases": [],
            "source": compact(collated.get("source")),
            "sourceOriginal": compact(collated.get("source")),
            "prescriptionOriginal": compact(collated.get("recordedComposition")) or None,
            "ingredients": collated["ingredients"],
            "dosageForm": compact(collated.get("dosageForm")) or None,
            "sourceClass": "verified_reference_catalog",
            "sourceCatalog": "adjudicated_catalog_collation",
            "adjudicatedIndications": collated.get("indications") or [],
            **({"functions": collated["functions"]} if collated.get("functions") else {}),
            "displayName": compact(collated.get("displayName")) or cname,
            "collationIdentityLockAllowed": collated["identityLockAllowed"],
            "collationRetrievalAllowed": collated["retrievalAllowed"],
            "collationAdministration": compact(collated.get("administration")),
            "verification": [{
                "title": (
                    f"目录校勘新增：{compact(collated.get('sectionBoundary'))}"
                    f"｜{compact(collated.get('collationNote'))}"
                ),
                "url": compact(collated.get("evidenceUrl")),
                "sourceRef": collation["adjudicationRef"],
            }],
            "curatedSyndromeTags": [],
        }
        governed_identity_keys.add(ckey)
    applied_rewrites: list[str] = []
    for (rname, rsource), rewrite in collation["rewrites"].items():
        target = governed.get(rname)
        if not target:
            raise SystemExit(f"T8 catalog collation rewrite target missing from catalog: {rname}")
        if compact(target.get("source")) != rsource:
            # 出处对不上说明目录已经变过；静默改写会把校勘结论落到另一条记录上。
            raise SystemExit(
                f"T8 catalog collation rewrite target source mismatch: {rname} "
                f"expected {rsource}, found {compact(target.get('source'))}"
            )
        target["ingredients"] = rewrite["ingredients"]
        target["source"] = compact(rewrite.get("source"))
        target["sourceOriginal"] = compact(rewrite.get("source"))
        target["prescriptionOriginal"] = compact(rewrite.get("recordedComposition")) or None
        target["adjudicatedIndications"] = rewrite.get("indications") or []
        target["displayName"] = compact(rewrite.get("displayName")) or rname
        target["collationIdentityLockAllowed"] = rewrite["identityLockAllowed"]
        target["collationRetrievalAllowed"] = rewrite["retrievalAllowed"]
        target["collationAdministration"] = compact(rewrite.get("administration"))
        target.setdefault("verification", []).append({
            "title": f"目录校勘组成重录：{compact(rewrite.get('collationNote'))}",
            "url": compact(rewrite.get("evidenceUrl")),
            "sourceRef": collation["adjudicationRef"],
        })
        applied_rewrites.append(f"{rname}@{rsource} → {compact(rewrite.get('source'))}:{len(rewrite['ingredients'])}味")

    # fail-closed 覆盖断言：SZJG 标准方与经典名方**必须全量在册**。
    # 项目补充先于标准方占位 + 上限截断 = 标准方被静默挤出（方书二批后实测 406/703 缺失，
    # 右归丸/三仁汤都在其中，检索回归立刻变红）。上限再充裕也只是缓冲，这里才是门禁：
    # 源域继续增长撞上 FORMULA_CATALOG_TARGET 时，构建直接失败，而不是悄悄少几首标准方。
    # 等价口径与构建自身去重一致（formula_identity_key）：济生肾气丸加减 由 济生肾气丸 覆盖、
    # 苇茎汤 由经典层同名条目覆盖,均视为在册——否则断言会把去重语义误报成截断。
    governed_keys = {formula_identity_key(name) for name in governed}
    # 结构性错位的行是**显式拒收**，不是截断——它们的 name 字段存的是编码而不是方名，
    # 整行数据都错了位（组成里是书名）。把它们计入「被截断」会让这条守卫报一个假警，
    # 促使人去调 FORMULA_CATALOG_TARGET，而真正该做的是回源重录。两者必须分开。
    malformed_standard_keys = {formula_identity_key(code) for code in malformed_standard_rows}
    missing_standard = sorted(
        {formula_identity_key(item["name"]) for item in standard_rows}
        - governed_keys
        - malformed_standard_keys
        # 加味逍遥散按治理裁定以具名变体「加味逍遥散（《审视瑶函》暴盲方）」入库,本名不出现属预期
        - ({formula_identity_key("加味逍遥散")} if any("审视瑶函" in name and "加味逍遥散" in name for name in governed) else set())
    )
    if malformed_standard_rows:
        print(json.dumps({
            "warning": "szjg_standard_rows_rejected_as_malformed",
            "note": "整行错位（name=编码、ingredients=出处书名），已拒收，需回源第 85 页重录",
            "codes": malformed_standard_rows,
        }, ensure_ascii=False))
    if missing_standard:
        raise SystemExit(
            f"T8 catalog silently truncated {len(missing_standard)} SZJG standard formulas "
            f"(e.g. {missing_standard[:5]}); raise FORMULA_CATALOG_TARGET or reprioritise — never ship a truncated standard layer."
        )

    entries = []
    # 被给药途径闸中和掉的**人工裁定**行：它们仍留在 source 表里（是人工判断的记录），
    # 但不再生效。每次构建打印出来，避免变成一笔看不见的债——
    # 「源表里有、实际不生效」正是本项目最怕的那种静默分叉。
    neutralized_curated_tags: list[str] = []
    dropped_name_composition_mismatches: list[str] = []
    dropped_collated_chapters: list[str] = []
    quarantined_collated_chapters: list[str] = []
    disease_named_entries: list[str] = []
    restored_name_composition: list[str] = []
    renamed_name_composition: list[str] = []
    clinician_dose_names = clinician_dose_ingredient_names()
    endangered_or_banned_names = endangered_or_banned_ingredient_names()
    controlled_or_toxic_clinician_names = controlled_or_toxic_clinician_ingredient_names()
    explicitly_not_blocked_names = explicitly_not_blocked_herb_names()
    for name, item in sorted(governed.items()):
        # 甲方核定表落地（2026-08-09）：恢复组成 / 剔除 / 题名规范。
        # 恢复优先于剔除——医生给出了通行组成的，救回来比剔掉更有价值
        # （春泽汤、资生丸这类常用方身上还挂着人工做过的证候标签裁定）。
        approved = name_composition_actions.get((name, item.get("source") or ""))
        if approved and approved["action"] == "restore":
            item = {**item, "ingredients": list(approved["ingredients"])}
            restored_name_composition.append(
                f"{name}@{item.get('source') or ''}:{len(approved['ingredients'])}味"
            )
        if approved and approved.get("displayName"):
            # 题名规范只改**展示名**，不改身份键：身份键改了会让既有裁定表、别名表、
            # 归档产物里的引用全部悬空——那是比题名不规范严重得多的问题。
            item = {**item, "displayName": approved["displayName"]}
            renamed_name_composition.append(f"{name} → {approved['displayName']}")
        # 删除决定统一由 resolve_catalog_removals 汇合（甲方核定表 drop + 机器裁定
        # mismatched/high + 章节伪方校勘）。此处只执行，不再各自判一遍——
        # 判据分散在多处正是本仓库最常复发的缺陷形状。
        removal_reason = catalog_removals.get((name, item.get("source") or ""))
        if removal_reason:
            if removal_reason.startswith("collated_chapter_split:"):
                dropped_collated_chapters.append(f"{name}@{item.get('source') or ''}")
            else:
                dropped_name_composition_mismatches.append(f"{name}@{item.get('source') or ''}")
            continue
        indication_entry = indications_by_name.get(name, {})
        # 裁定级主治(同名异方基线换版/变体)优先于各来源层——换版后来源层的旧版主治必须让位。
        indications = item.get("adjudicatedIndications") or indication_entry.get("indications") or verified.get(name, {}).get("indications") or item.get("standardIndications") or []
        if not indications and item["sourceClass"] == "official_classic_catalog":
            source_indication = official_source_indication(item.get("sourceOriginal"))
            if source_indication:
                indications = [source_indication]
        searchable_text = "；".join([name, *item.get("aliases", []), *indications])
        ingredient_links = linked_ingredients(item["ingredients"], resolution_index, name, identity_adjudications)
        identity_blocking_reasons = []
        if not item["source"]:
            identity_blocking_reasons.append("missing_standard_source")
        if not item["ingredients"]:
            identity_blocking_reasons.append("missing_standard_ingredients")
        if not indications:
            identity_blocking_reasons.append("missing_governed_indication")
        # 校勘新增条目的资格闸：拟名不得冒充古方专名去命名处方；外治法不应命名内服处方。
        if item.get("collationIdentityLockAllowed") is False:
            identity_blocking_reasons.append("collation_proper_name_or_route_denies_identity_lock")
        # 章节题被压成的合抄组成不得命名、不得编译剂量（见 is_collated_chapter_entry）。
        # 中医师已逐条核过的两条走删除；其余只取消资格并进复核队列，等回源拆分。
        # 方名字段里存的其实是病名/证候名（痰饮《时方妙用》= 二陈汤的组成）。
        # 不能拿它去命名医生的处方，但它仍是有价值的文献记录，故只取消命名资格、保留检索。
        if is_disease_name_masquerading_as_formula(name):
            identity_blocking_reasons.append("formula_name_is_governed_disease_or_syndrome_term")
            disease_named_entries.append(f"{name}@{item.get('source') or ''}")
        if is_collated_chapter_entry(name, item["ingredients"]):
            identity_blocking_reasons.append("composition_is_collated_chapter_requires_source_split")
            quarantined_collated_chapters.append(f"{name}@{item.get('source') or ''}:{len(item['ingredients'])}味")
        dose_blocking_reasons = []
        # 「由医师确定用量」类成分不参与剂量可编译性判定（见 clinician_dose_ingredient_names）。
        # 歧义属名不进这一条：它的阻断理由与处置都不同（见下方
        # ingredient_variety_ambiguous_requires_clinician_selection）。混进来会让
        # 「品种待指定」被当成「查无此药」，既给错提示，也走不到扣除通道。
        unresolved_ingredients = [
            link["rawName"] for link in ingredient_links
            if not link.get("autoResolvable")
            # 身份分叉且至少两个候选 → 走「品种待指定」通道；没有候选的「封闭」身份（关木通/广防己/雷公藤/
            # 莽草/蜘蛛…被明令不可自动落药的药）不是「品种待选」而是「这一味不能由系统落药」，
            # 必须像 unmapped 一样阻断剂量编译。2026-09-30 之前它们既不进这里、也进不了 variety_undetermined，
            # 含它们的方悄悄保持 doseCompilationEligible=true，与运行时闸门不一致。
            and (not is_variety_forked_link(link) or len(variety_candidate_names(link.get("rawName"), resolution_index)) < 2)
            and not is_dose_exempt_link(link, clinician_dose_names)
        ]
        # 单字药名不是「解析不出剂量」，是**数据缺陷**：源书为 GB18030，古籍生僻字（如黄芪的「耆」）
        # 丢字后只剩单字残留（实测 13 处「黄」、若干「芍」）。把它按普通剂量缺口埋进
        # unresolvedDoseIngredientNames，会让一个抽取 bug 长期伪装成治理进度问题。
        # 这里单列出来，使其以数据缺陷的身份可见；不做任何猜测性补全——
        # 单字药名无法安全推断（黄=黄芪/黄芩/黄连/大黄…），必须回源修抽取或人工裁定。
        corrupt_ingredient_names = sorted({
            link["rawName"] for link in ingredient_links
            if is_identity_indeterminate_herb_name(link.get("rawName"))
        })
        # 品种未定的味：T9 给出多个候选品种而没有唯一解（芍药→白芍/赤芍）。
        # 与 unresolved（完全查不到）和 corrupt（单字残片）都不同，独立成一条理由——
        # 医生要做的动作是**指定品种**，不是补一条剂量、也不是回源修抽取。
        variety_undetermined_ingredients = [
            {"name": link["rawName"], "candidates": variety_candidate_names(link["rawName"], resolution_index)}
            for link in ingredient_links
            if is_variety_forked_link(link)
            and not is_identity_indeterminate_herb_name(link.get("rawName"))
            and len(variety_candidate_names(link.get("rawName"), resolution_index)) >= 2
        ]
        variety_undetermined_names = sorted({row["name"] for row in variety_undetermined_ingredients})
        if variety_undetermined_names:
            dose_blocking_reasons.append("ingredient_variety_ambiguous_requires_clinician_selection")
        # 身份核验放行的等价品种。三个来源，都归到同一个字段，运行时只读这一个字段：
        #   ① 目录记的就是裸属名（芍药）——处方写白芍或赤芍都算命中；
        #   ② 裁定品种但证据只到**推断级**——推断猜错不该让医生丢一个方名；
        #   ③ 后世版本分叉登记（犀角地黄汤赤芍本/白芍本并存）。
        # 只作用于「这张处方是不是 X 方」，不参与剂量编译、十八反十九畏、特殊人群门禁、
        # 管制毒性排除——那些一律按处方里**实际写的那味药**判。
        variety_flexible_ingredients = []
        for link in ingredient_links:
            raw_name = compact(link.get("rawName"))
            candidates = variety_candidate_names(raw_name, resolution_index)
            adjudication = identity_adjudications.get((name, raw_name))
            if is_variety_forked_link(link) and len(candidates) >= 2:
                variety_flexible_ingredients.append({
                    "recordedName": raw_name,
                    "acceptedNames": sorted({raw_name, *candidates}),
                    "reason": "catalog_records_bare_genus",
                })
            elif adjudication and adjudication["evidenceTier"] in IDENTITY_ADJUDICATION_INFERRED_TIERS and candidates:
                variety_flexible_ingredients.append({
                    "recordedName": adjudication["resolvedIngredient"],
                    # 裁定品种本身必须在互认集合里：贝母的 T9 候选集是[伊贝母,川贝母,平贝母]，
                    # 裁定结果却可能是候选集之外的浙贝母——漏掉它会让目录值自己不被自己接受。
                    "acceptedNames": sorted({raw_name, adjudication["resolvedIngredient"], *candidates}),
                    "reason": f"adjudication_evidence_is_inferential:{adjudication['evidenceTier']}",
                })
        branch = variety_branches.get(name)
        if branch:
            recorded_present = any(
                compact(link.get("canonicalName")) == branch["recordedVariety"]
                or compact(link.get("rawName")) == branch["recordedVariety"]
                for link in ingredient_links
            )
            if not recorded_present:
                raise SystemExit(
                    f"T8 variety branch records a variety the catalog entry does not contain: "
                    f"{name}->{branch['recordedVariety']}"
                )
            variety_flexible_ingredients.append({
                "recordedName": branch["recordedVariety"],
                "acceptedNames": sorted({branch["recordedVariety"], *branch["alsoAttested"]}),
                "reason": "later_editions_attest_both_varieties",
            })
        if unresolved_ingredients:
            dose_blocking_reasons.append("ingredient_identity_requires_resolution")
        # 单字残片独立成一条阻断理由，不并进上面那条：它的处置不是「补一条剂量」，
        # 而是**回源修抽取或人工裁定品种**，下游据此给出正确的转人工提示。
        # 这条阻断在下面的「扣除毒性/无边界味」分支里不会被摘除——扣除只处理
        # 身份可解析的味，残片按定义身份不可解析。
        if corrupt_ingredient_names:
            dose_blocking_reasons.append("ingredient_name_corrupt_requires_source_repair")
        missing_dose_boundaries = [
            link["rawName"]
            for link in ingredient_links
            if link.get("autoResolvable")
            # 只认原名与 T9 规范名，**不做炮制剥离**：炮制不改变「有没有豁免身份」，
            # 却实实在在改变用法用量——煅石膏主外用收湿敛疮，套用石膏 15-60g 的内服区间
            # 是错的。剥离只用于豁免表分类（is_clinician_dose_name），不用于数值边界。
            and not any(
                compact(value) in numeric_dose_names
                for value in (
                    link.get("doseCanonicalName"), link.get("canonicalName"), link.get("rawName"),
                )
                if compact(value)
            )
            and not is_clinician_dose_name(link.get("rawName"), clinician_dose_names)
        ]
        if missing_dose_boundaries:
            dose_blocking_reasons.append("ingredient_numeric_dose_boundary_missing")
        # 监管轴：管制品种(麻醉药品 / 医疗用毒性药品目录 28 种)不得自动编制剂量。
        # 与上面两项并列而不合并——它阻断的理由不是"算不出剂量"，而是"这个动作系统没资格做"，
        # 在 doseBlockingReasons 里保留独立取值，下游才能给出正确的转人工提示。
        controlled_toxic_ingredients = sorted({
            link["rawName"]
            for link in ingredient_links
            if link.get("autoResolvable")
            and (
                compact(link.get("doseCanonicalName") or link.get("canonicalName")) in controlled_toxic_names
                or any(
                    compact(val) in controlled_or_toxic_clinician_names
                    for val in (link.get("rawName"), link.get("canonicalName"), link.get("doseCanonicalName"))
                    if compact(val)
                )
                or (
                    not any(
                        compact(val) in explicitly_not_blocked_names
                        for val in (link.get("rawName"), link.get("canonicalName"), link.get("doseCanonicalName"))
                        if compact(val)
                    )
                    and any(
                        variant in controlled_or_toxic_clinician_names
                        for variant in name_variants(
                            link.get("rawName"), link.get("canonicalName"), link.get("doseCanonicalName"),
                        )
                    )
                )
            )
        })
        # 管制品种不再阻断整方编译（甲方 2026-08-01 决策：降低门禁、审方兜底），但**必须**
        # 在载荷里保持独立可见：下游据此把该药味标为 toxic_regulated、提升告警级别，
        # 医师按监管要求单独处理，灵犀审方另有一道复核。保留字段而不保留阻断，是本次下调的边界。
        # 监管轴保留阻断（即便产品侧已降低其余门禁）：处方权绑定医师个人、须走专用处方载体，
        # 这不是「算不出剂量」而是「系统没有资格做」，审方兜底替代不了处方权。
        if controlled_toxic_ingredients:
            dose_blocking_reasons.append("ingredient_controlled_toxic_requires_manual_prescription")
        endangered_or_banned_ingredients = sorted({
            link["rawName"]
            for link in ingredient_links
            if link.get("autoResolvable")
            and any(
                variant in endangered_or_banned_names
                for variant in name_variants(
                    link.get("rawName"), link.get("canonicalName"), link.get("doseCanonicalName"),
                )
            )
        })
        if endangered_or_banned_ingredients:
            # 法律禁用或定点资质限制不是“该味由医生补量”就能解除的数据缺口；不进入下面的
            # 扣除豁免分支，整方保持不可自动编译剂量。
            dose_blocking_reasons.append("ingredient_endangered_or_banned_requires_legal_eligibility")

        # ── 毒性/管制味不作废整方，改为「扣除该味 + 其余正常编译 + 医师单独处理 + 强制审方」──
        # 原口径把「方里有一味系统不敢定量」等同于「这张方不能用」。代价是 521/2915 张受治理方
        # 整体退化为只给方名：天王补心丹因古方组成含朱砂（可解析、但剂量库无数值边界）被整方作废，
        # 病例锁到方了仍然 0 味。而项目既有政策本就是「毒性药走审方警示而非剂量阻断」——
        # 整方作废与该政策自相矛盾。
        #
        # 扣除的边界（不是全面放开）：
        #   · 只扣**身份可解析**的味。水银/黄丹/穿山甲/犀角这类连规范名都定不下来的，
        #     以及单字残缺（数据缺陷，如「黄」「砂」），继续整方阻断——把它们印成
        #     「用量由医师确定」比不给更糟。
        #   · 扣除后可编译组成必须仍 ≥3 味且 ≥ 原方 60%：安宫牛黄丸这类**方义就在毒性味上**的，
        #     扣完不成方，保持阻断。
        #   · 扣除的味整体进 manualDoseIngredientNames，下游必须显式呈现并转医师/审方，
        #     系统不替它们担保剂量。
        # 品种未定的味按同一模式扣除：目录不替它选品种，改为「扣除 + 医师指定品种与用量 +
        # 强制审方」。它不满足上面「只扣身份可解析的味」的条件，所以单列——但同样受
        # ≥3 味 / ≥60% 的守卫约束：二母散(2味含贝母)、当归贝母苦参丸(3味)、千缗汤(3味含皂角)
        # 这类**方义就落在歧义味上**的方，扣完不成方，继续整方阻断才是对的。
        deducted_dose_ingredients = sorted({
            link["rawName"] for link in ingredient_links
            if (
                link.get("autoResolvable")
                and link["rawName"] in set(missing_dose_boundaries) | set(controlled_toxic_ingredients)
            ) or link["rawName"] in set(variety_undetermined_names)
        })
        deducted_non_variety_links = [
            link for link in ingredient_links
            if link.get("autoResolvable")
            and link["rawName"] in (set(missing_dose_boundaries) | set(controlled_toxic_ingredients))
        ]
        compilable_ingredient_count = len([
            link for link in ingredient_links
            if link["rawName"] not in set(deducted_dose_ingredients)
        ])
        deduction_preserves_formula = (
            compilable_ingredient_count >= 3
            and compilable_ingredient_count >= 0.6 * max(1, len(ingredient_links))
            and not deduction_drops_name_bearing_herb(name, deducted_non_variety_links, resolution_index)
        )
        if deducted_dose_ingredients and deduction_preserves_formula:
            dose_blocking_reasons = [
                reason for reason in dose_blocking_reasons
                if reason not in {
                    "ingredient_numeric_dose_boundary_missing",
                    "ingredient_controlled_toxic_requires_manual_prescription",
                    "ingredient_variety_ambiguous_requires_clinician_selection",
                }
            ]
        else:
            deducted_dose_ingredients = []
        controlled_toxic_notice = (
            "ingredient_controlled_toxic_requires_manual_prescription" if controlled_toxic_ingredients else ""
        )
        if item["sourceClass"] == "verified_reference_catalog":
            governance_status = "project_reference_verified"
        elif item["sourceClass"] == "official_local_formula_standard":
            governance_status = "official_local_standard_identity_verified"
        else:
            governance_status = "regulatory_source_verified"
        machine_syndrome_tags = derived_tag_ids(searchable_text, syndrome_terms)
        curated_syndrome_relations = curated_relations_by_formula.get(name, [])
        curated_syndrome_tags = list(dict.fromkeys([
            *(item.get("curatedSyndromeTags") or []),
            *adjudicated_tags_by_formula.get(name, []),
            *(relation["syndromeId"] for relation in curated_syndrome_relations),
        ]))
        # 给药途径闸放在**标签组装处**，一次覆盖全部四个来源：verified 补充表的
        # curatedSyndromeTags、人工裁定表、T8 高频证候-方剂关系表，以及 derived_tag_ids 机器派生。
        # 分别在每扇门加闸就是又一次「同一判据多处各写各的」——实测机器派生那一扇占泄漏的一半以上，
        # 只堵人工门等于堵了一半。
        syndrome_tag_rejection = syndrome_tag_route_rejection("；".join(indications))
        # 章节合抄条目走同一扇闸，而不是另开一条通道：它的「组成」是多方拼出来的，
        # 挂在它身上的证候标签指向的不是任何一张真方。实测 7 条隔离条目带着人工证候裁定
        # （治诸水肿方 22 味、治疥及疠疡风方 31 味…）——那些裁定花在了不存在的方上，
        # 随隔离失效是正确的，但必须**带理由地**失效并被打印出来，不能悄悄没了。
        if not syndrome_tag_rejection and "composition_is_collated_chapter_requires_source_split" in identity_blocking_reasons:
            syndrome_tag_rejection = "collated_chapter:composition_is_multi_formula_collation"
        if syndrome_tag_rejection and (adjudicated_tags_by_formula.get(name) or curated_syndrome_relations
                                       or (item.get("curatedSyndromeTags") or [])):
            neutralized_curated_tags.append(f"{name}({syndrome_tag_rejection})")
        if syndrome_tag_rejection:
            curated_syndrome_tags = []
            curated_syndrome_relations = []
            machine_syndrome_tags = []
        symptom_tags = sorted({
            concept["id"] for concept in retrieval_concepts
            if concept.get("domain", "symptom") == "symptom" and re.search(concept["indicationPattern"], searchable_text)
        })
        disease_tags = sorted({
            concept["id"] for concept in retrieval_concepts
            if concept.get("domain") == "disease" and re.search(concept["indicationPattern"], searchable_text)
        })
        identity_lock_eligible = not identity_blocking_reasons
        # 检索资格与方名锁定资格此前是同一个布尔值。校勘通道进来后两者必须分开——
        # 三类条目的正确处置各不相同，压成一个值必然错一头：
        #   · 拟名 / 外治法：不能命名医生的处方，但仍是有价值的文献证据 ⇒ 留检索。
        #   · 章节合抄：记录的「组成」是抽取程序拼出来的，不是任何一张真方；
        #     喂进 M03/M04 的证据上下文会直接误导模型 ⇒ 取消检索。
        #   · historical_only（钩吻/铅/砷等历史毒物，或药材已不可辨识）⇒ 只留档，取消检索。
        retrieval_denied_reasons = {
            reason for reason in identity_blocking_reasons
            if reason not in {
                "collation_proper_name_or_route_denies_identity_lock",
                "formula_name_is_governed_disease_or_syndrome_term",
            }
        }
        retrieval_eligible = item.get("scope") != "lineage" and not retrieval_denied_reasons and item.get("collationRetrievalAllowed", True)
        entries.append({
            "id": indication_entry.get("id") or stable_id("TCM-FORMULA", name, item["source"]),
            **item,
            "ingredientLinks": ingredient_links,
            "indications": indications,
            "syndromeTags": list(dict.fromkeys([*curated_syndrome_tags, *machine_syndrome_tags])),
            "curatedSyndromeTags": curated_syndrome_tags,
            "curatedSyndromeRelations": curated_syndrome_relations,
            "natureTags": derived_tag_ids(searchable_text, nature_terms),
            "locationTags": derived_tag_ids(searchable_text, location_terms),
            "symptomTags": symptom_tags,
            "diseaseTags": disease_tags,
            "syndromeTagRejection": syndrome_tag_rejection,
            "tagGovernanceStatus": (
                "external_route_or_source_declines_differentiation" if syndrome_tag_rejection
                else "governed_source_text_derived_plus_curated_relations" if curated_syndrome_tags
                else "governed_source_text_derived_index"
            ),
            "governanceStatus": governance_status,
            # 题名规范建议（甲方核定表）。只作展示，不改身份键 name——
            # 改身份键会让既有裁定表/别名表/归档产物里的引用全部悬空。
            "displayName": item.get("displayName") or name,
            "retrievalEligible": retrieval_eligible,
            "identityLockEligible": identity_lock_eligible,
            "prescriptionLockEligible": identity_lock_eligible,
            "doseCompilationEligible": identity_lock_eligible and not dose_blocking_reasons,
            "requiresPatientSpecificDoseCompilation": True,
            "requiresPostPrescriptionAudit": True,
            "identityBlockingReasons": identity_blocking_reasons,
            "doseBlockingReasons": dose_blocking_reasons,
            "controlledToxicIngredientNames": controlled_toxic_ingredients,
            "endangeredOrBannedIngredientNames": endangered_or_banned_ingredients,
            "controlledToxicNotice": controlled_toxic_notice,
            "unresolvedDoseIngredientNames": unresolved_ingredients,
            "corruptIngredientNames": corrupt_ingredient_names,
            "missingDoseBoundaryIngredientNames": missing_dose_boundaries,
            # 已从可编译组成中扣除、转由医师单独确定用量并经审方复核的味（见上方扣除边界）。
            "manualDoseIngredientNames": deducted_dose_ingredients,
            "clinicianDoseIngredientNames": sorted({
                link["rawName"] for link in ingredient_links
                if is_dose_exempt_link(link, clinician_dose_names)
            }),
            # 品种未定的味：知道是药，不知道是哪一味。医生要做的动作是**指定品种**，
            # 不是「确定用量」——下游据此给出正确提示，不能只显示「用量由医师确定」。
            "varietyUndeterminedIngredients": variety_undetermined_ingredients,
            # 身份核验放行的等价品种（只影响「这张处方是不是 X 方」，不影响剂量与安全判定）。
            "varietyFlexibleIngredients": variety_flexible_ingredients,
            "blockingReasons": identity_blocking_reasons,
        })

    evidence_adjudications = []
    all_formulas = source.get("formulas", {})
    for name in HIGH_FREQUENCY_REVIEW_QUEUE:
        variants = all_formulas.get(name, [])
        baseline = {**standard_by_name[name], **FORMULA_STANDARD_OVERRIDES.get(name, {}), **FORMULA_STANDARD_SOURCE_CORRECTIONS.get(name, {})}
        baseline_source = compact(baseline["source"]).strip("《》。")
        disposed_variants = []
        for item in variants:
            variant_source = compact(item.get("source")).strip("《》。")
            source_aligned = bool(baseline_source and baseline_source in variant_source)
            disposed_variants.append({
                "source": compact(item.get("source")),
                "ingredients": item.get("ingredients") or [],
                "ingredientLinks": linked_ingredients(item.get("ingredients") or [], resolution_index, compact(item.get("name")), identity_adjudications),
                "disposition": "source_aligned_supporting_variant" if source_aligned else "historical_same_name_variant_not_baseline",
                "runtimeEligible": False,
                "reason": "与治理基线来源相符但仍以标准组成优先" if source_aligned else "同名不等于同方；保留供考证但不参与运行时锁方",
            })
        evidence_adjudications.append({
            "id": stable_id("TCM-FORMULA-ADJUDICATION", name),
            "name": name,
            "governanceStatus": "evidence_identity_adjudicated",
            "adjudicationMethod": "official_local_standard_baseline_plus_full_same_name_variant_disposition",
            "standardBaseline": {
                "standardCode": baseline["code"],
                "source": baseline["source"],
                "ingredients": baseline["ingredients"],
                "functions": baseline["functions"],
                "indications": baseline["indications"],
                "sourceRef": "SRC-SZJG-TCM-FORMULA-2011",
            },
            "retrievalEligible": False,
            "identityLockEligible": True,
            "prescriptionLockEligible": True,
            "requiresPatientSpecificDoseCompilation": True,
            "requiresPostPrescriptionAudit": True,
            "blockingReasons": [],
            "variants": disposed_variants,
        })

    review_queue: list[dict[str, Any]] = []
    runtime_entry_by_name = {
        item["name"]: item for item in entries if item.get("retrievalEligible")
    }
    runtime_reachable_relations = [
        relation for relation in resolved_high_frequency_relations
        if all(
            formula_name in runtime_entry_by_name
            and relation["syndromeId"] in runtime_entry_by_name[formula_name].get("syndromeTags", [])
            and any(
                item.get("syndromeId") == relation["syndromeId"]
                for item in runtime_entry_by_name[formula_name].get("curatedSyndromeRelations", [])
            )
            for formula_name in relation["formulaNames"]
        )
    ]
    if len(runtime_reachable_relations) != len(high_frequency_relations):
        unreachable = sorted(
            f'{item["syndrome"]}->{",".join(item["formulaNames"])}'
            for item in resolved_high_frequency_relations
            if item not in runtime_reachable_relations
        )
        raise SystemExit(
            "T8 high-frequency relations are not runtime reachable: "
            + "; ".join(unreachable)
        )

    textbook_functions_filled = fill_textbook_functions(entries)

    payload = {
        "schemaVersion": "tcm-formula-governed-catalog-v2",
        "sources": [
            {"file": FORMULA_SOURCE.name, "sha256": sha256(FORMULA_SOURCE)},
            *([{"file": TEXTBOOK_FUNCTIONS.name, "sha256": sha256(TEXTBOOK_FUNCTIONS)}] if TEXTBOOK_FUNCTIONS.exists() else []),
            *([{"file": CURATED_FUNCTIONS.name, "sha256": sha256(CURATED_FUNCTIONS)}] if CURATED_FUNCTIONS.exists() else []),
            {"file": FORMULA_INDICATIONS.name, "sha256": sha256(FORMULA_INDICATIONS)},
            {"file": VERIFIED_FORMULAS.name, "sha256": sha256(VERIFIED_FORMULAS)},
            {
                "file": HIGH_FREQUENCY_SYNDROME_FORMULA_RELATIONS.name,
                "sha256": sha256(HIGH_FREQUENCY_SYNDROME_FORMULA_RELATIONS),
            },
            {"file": FORMULA_STANDARD_SOURCE.name, "sha256": sha256(FORMULA_STANDARD_SOURCE)},
            {"file": HERB_OUTPUT.name, "sha256": sha256(HERB_OUTPUT)},
            {"sourceRef": "SRC-SZJG-TCM-FORMULA-2011", "url": FORMULA_STANDARD_URL},
        ],
        "governance": {
            "status": "governed_identity_catalog_with_separate_dose_and_audit_gates",
            "runtimePolicy": "identityLockEligible 只治理方名身份和方证检索；患者级剂量由 M04 独立编译，真实处方采用前必须经过处方后审方。三者不得相互替代或反向锁死。",
            "scopeNote": "目录目标固定为500首；深圳标准提供方名、来源、组成、功效和主治，不冒充患者级剂量依据。八个高频方的同名异方另存裁定记录，但不重复进入检索集合。",
            "sameNamePolicy": "门诊裸词“加味逍遥散”按别名归入丹栀逍遥散；只有明确《审视瑶函》或暴盲语境才进入具名眼科变体。",
        },
        "summary": {
            "textbookFunctionsFilled": textbook_functions_filled,
            "syndromeTagRouteRejectedCount": sum(bool(item.get("syndromeTagRejection")) for item in entries),
            "syndromeTagCuratedNeutralizedCount": len(neutralized_curated_tags),
            # 名实不符被整条剔除的条目。落进 summary 而不只是打印，
            # 是为了让测试能对「剔除集合 == 裁定集合」做确定性断言。
            "nameCompositionMismatchDropped": dropped_name_composition_mismatches,
            "nameCompositionRestored": restored_name_composition,
            "nameCompositionRenamed": renamed_name_composition,
            # 目录校勘（ADJ-COLLATION-20260809）：删除的章节伪方、重录的条目、
            # 结构上同类但尚未逐条回源核定因而只取消资格的条目。
            "collatedChapterDropped": dropped_collated_chapters,
            "collatedChapterQuarantined": sorted(quarantined_collated_chapters),
            "diseaseNamedEntriesDisqualified": sorted(disease_named_entries),
            "collationRewritten": applied_rewrites,
            "collationAdded": sorted(item["name"] for item in collation["additions"]),
            "varietyFlexibleFormulaCount": sum(bool(item.get("varietyFlexibleIngredients")) for item in entries),
            "varietyUndeterminedFormulaCount": sum(bool(item.get("varietyUndeterminedIngredients")) for item in entries),
            "governedFormulaCount": len(entries),
            "prescriptionLockEligibleCount": sum(bool(item["prescriptionLockEligible"]) for item in entries),
            "identityLockEligibleCount": sum(bool(item["identityLockEligible"]) for item in entries),
            "doseCompilationEligibleCount": sum(bool(item["doseCompilationEligible"]) for item in entries),
            "symptomTaggedFormulaCount": sum(bool(item["symptomTags"]) for item in entries),
            "diseaseTaggedFormulaCount": sum(bool(item["diseaseTags"]) for item in entries),
            "syndromeTaggedFormulaCount": sum(bool(item["syndromeTags"]) for item in entries),
            "locationTaggedFormulaCount": sum(bool(item["locationTags"]) for item in entries),
            "natureTaggedFormulaCount": sum(bool(item["natureTags"]) for item in entries),
            "candidateFormulaCount": len(review_queue),
            "candidateVariantCount": sum(len(item["variants"]) for item in review_queue),
            "evidenceAdjudicatedFormulaCount": len(evidence_adjudications),
            "disposedSameNameVariantCount": sum(len(item["variants"]) for item in evidence_adjudications),
            "sourceUniverseFormulaNameCount": source.get("formulaNameCount"),
            "sourceUniverseRowCount": source.get("sourceRowCount"),
            "highFrequencySyndromeTargetCount": len(high_frequency_relations),
            "highFrequencySyndromeSourceResolvedCount": len(resolved_high_frequency_syndrome_ids),
            "highFrequencySyndromeRuntimeReachableCount": len(runtime_reachable_relations),
            "highFrequencySyndromeCoveredCount": len(runtime_reachable_relations),
            "curatedSyndromeFormulaRelationCount": sum(
                len(item["curatedSyndromeRelations"]) for item in entries
            ),
        },
        "entries": with_transcription_fixes(entries),
        "reviewQueue": review_queue,
        "evidenceAdjudications": evidence_adjudications,
    }
    write_json(FORMULA_OUTPUT, payload)
    return payload


def table_record(table_id: str, file_name: str) -> dict[str, Any]:
    path = DATA_ROOT / file_name
    payload = read_json(path)
    if table_id in {"T1", "T4"}:
        record_count = len(payload.get("entries", [])) + len(payload.get("clinicalExtensions", []))
    elif table_id in {"T2", "T3"}:
        record_count = len(payload.get("entries", []))
    elif table_id == "T5":
        record_count = len(payload.get("groups", []))
    elif table_id == "T6":
        record_count = len(payload.get("categoryRules", []))
    elif table_id == "T7":
        record_count = len(payload.get("entries", []))
    elif table_id == "T8":
        record_count = len(payload.get("entries", []))
    else:
        record_count = len(payload.get("entries", []))
    return {
        "id": table_id,
        "file": file_name,
        "schemaVersion": payload.get("schemaVersion"),
        "sha256": sha256(path),
        "recordCount": record_count,
    }


def build_formula_retrieval_index(formula_catalog: dict[str, Any]) -> dict[str, Any]:
    """Compile T8 relations once so runtime retrieval never re-derives formula associations."""
    concepts = read_json(FORMULA_RETRIEVAL_CONCEPTS).get("entries", [])
    syndrome_to_formula_ids: defaultdict[str, list[str]] = defaultdict(list)
    nature_to_formula_ids: defaultdict[str, list[str]] = defaultdict(list)
    location_to_formula_ids: defaultdict[str, list[str]] = defaultdict(list)
    symptom_to_formula_ids: defaultdict[str, list[str]] = defaultdict(list)
    disease_to_formula_ids: defaultdict[str, list[str]] = defaultdict(list)
    concept_to_formula_ids: defaultdict[str, list[str]] = defaultdict(list)

    runtime_entries = [item for item in formula_catalog.get("entries", []) if item.get("retrievalEligible") and item.get("scope") != "lineage"]
    runtime_entries.extend({
        "id": item["id"],
        "name": item["name"],
        "aliases": [],
        "indications": item["standardBaseline"].get("indications") or [],
        "syndromeTags": [],
        "natureTags": [],
        "locationTags": [],
    } for item in formula_catalog.get("evidenceAdjudications", []) if item.get("retrievalEligible"))
    for item in runtime_entries:
        formula_id = item["id"]
        for tag in item.get("syndromeTags", []):
            syndrome_to_formula_ids[tag].append(formula_id)
        for tag in item.get("natureTags", []):
            nature_to_formula_ids[tag].append(formula_id)
        for tag in item.get("locationTags", []):
            location_to_formula_ids[tag].append(formula_id)
        for tag in item.get("symptomTags", []):
            symptom_to_formula_ids[tag].append(formula_id)
        for tag in item.get("diseaseTags", []):
            disease_to_formula_ids[tag].append(formula_id)
        indication_text = "；".join(item.get("indications") or [])
        for concept in concepts:
            if re.search(concept["indicationPattern"], indication_text):
                concept_to_formula_ids[concept["id"]].append(formula_id)

    def ordered(index: defaultdict[str, list[str]]) -> dict[str, list[str]]:
        return {key: list(dict.fromkeys(values)) for key, values in sorted(index.items())}

    ordered_syndrome_index = ordered(syndrome_to_formula_ids)
    relation_source = read_json(HIGH_FREQUENCY_SYNDROME_FORMULA_RELATIONS)
    canonical_by_token, alias_candidates_by_token = syndrome_resolution_maps()
    runtime_formula_id_by_name = {item["name"]: item["id"] for item in runtime_entries}
    runtime_reachable_syndrome_ids: set[str] = set()
    unreachable_relations: list[str] = []
    for relation in relation_source.get("entries", []):
        syndrome_name = compact(relation.get("syndrome"))
        syndrome_id = resolve_syndrome_id(
            syndrome_name,
            canonical_by_token,
            alias_candidates_by_token,
        )
        expected_formula_ids = [
            runtime_formula_id_by_name.get(compact(item.get("name")))
            for item in relation.get("formulas") or []
        ]
        if (
            syndrome_id
            and expected_formula_ids
            and all(formula_id and formula_id in ordered_syndrome_index.get(syndrome_id, []) for formula_id in expected_formula_ids)
        ):
            runtime_reachable_syndrome_ids.add(syndrome_id)
        else:
            unreachable_relations.append(
                f'{syndrome_name}->{",".join(compact(item.get("name")) for item in relation.get("formulas") or [])}'
            )
    target_count = len(relation_source.get("entries", []))
    if target_count < HIGH_FREQUENCY_RELATION_FLOOR or len(runtime_reachable_syndrome_ids) != target_count:
        raise SystemExit(
            "T8 retrieval index high-frequency runtime reachability failed: "
            f"target={target_count}, reachable={len(runtime_reachable_syndrome_ids)}, "
            f"unreachable={'; '.join(unreachable_relations)}"
        )

    payload = {
        "schemaVersion": "tcm-formula-retrieval-index-v2",
        "governanceTable": "T8",
        "sourceCatalog": {"file": FORMULA_OUTPUT.name, "sha256": sha256(FORMULA_OUTPUT)},
        "conceptSource": {"file": FORMULA_RETRIEVAL_CONCEPTS.name, "sha256": sha256(FORMULA_RETRIEVAL_CONCEPTS)},
        "curatedRelationSource": {
            "file": HIGH_FREQUENCY_SYNDROME_FORMULA_RELATIONS.name,
            "sha256": sha256(HIGH_FREQUENCY_SYNDROME_FORMULA_RELATIONS),
        },
        "policy": "Build-time inverted relations are retrieval evidence only. Formula identity locking requires case facts and M03 validation; M04 dose compilation and post-prescription audit remain separate gates.",
        "indexes": {
            "conceptToFormulaIds": ordered(concept_to_formula_ids),
            "syndromeToFormulaIds": ordered_syndrome_index,
            "natureToFormulaIds": ordered(nature_to_formula_ids),
            "locationToFormulaIds": ordered(location_to_formula_ids),
            "symptomToFormulaIds": ordered(symptom_to_formula_ids),
            "diseaseToFormulaIds": ordered(disease_to_formula_ids),
        },
        "summary": {
            "formulaCount": len(runtime_entries),
            "conceptCount": len(concepts),
            "conceptRelationCount": sum(len(values) for values in concept_to_formula_ids.values()),
            "syndromeRelationCount": sum(len(values) for values in syndrome_to_formula_ids.values()),
            "natureRelationCount": sum(len(values) for values in nature_to_formula_ids.values()),
            "locationRelationCount": sum(len(values) for values in location_to_formula_ids.values()),
            "symptomRelationCount": sum(len(values) for values in symptom_to_formula_ids.values()),
            "diseaseRelationCount": sum(len(values) for values in disease_to_formula_ids.values()),
            "highFrequencySyndromeTargetCount": formula_catalog["summary"]["highFrequencySyndromeTargetCount"],
            "highFrequencySyndromeSourceResolvedCount": formula_catalog["summary"]["highFrequencySyndromeSourceResolvedCount"],
            "highFrequencySyndromeRuntimeReachableCount": len(runtime_reachable_syndrome_ids),
            "highFrequencySyndromeCoveredCount": len(runtime_reachable_syndrome_ids),
            "curatedSyndromeFormulaRelationCount": formula_catalog["summary"]["curatedSyndromeFormulaRelationCount"],
        },
    }
    write_json(FORMULA_RETRIEVAL_INDEX_OUTPUT, payload)
    return payload


def main() -> None:
    herb_catalog, resolution_index = build_herb_catalog()
    # 概念表是目录标注（symptomTags/diseaseTags）与检索倒排索引的共同输入，必须先于二者生成。
    retrieval_concepts = build_retrieval_concepts()
    formula_catalog = build_formula_catalog(resolution_index, numeric_decoction_dose_names())
    symptom_tagged = formula_catalog["summary"]["symptomTaggedFormulaCount"]
    if symptom_tagged < SYMPTOM_TAGGED_FORMULA_FLOOR:
        raise SystemExit(
            f"T8 symptomTags coverage regressed: {symptom_tagged} < floor {SYMPTOM_TAGGED_FORMULA_FLOOR}"
        )
    formula_retrieval_index = build_formula_retrieval_index(formula_catalog)
    print(json.dumps({
        "retrievalConcepts": len(retrieval_concepts),
        "symptomTaggedFormulas": symptom_tagged,
        "symptomRelations": formula_retrieval_index["summary"]["symptomRelationCount"],
    }, ensure_ascii=False))
    manifest = {
        "schemaVersion": "clinical-governance-table-manifest-v1",
        "tables": [table_record(table_id, file_name) for table_id, file_name in TABLE_FILES.items()],
        "sourceRegistry": {
            "file": SOURCE_REGISTRY.name,
            "sha256": sha256(SOURCE_REGISTRY),
            "recordCount": len(read_json(SOURCE_REGISTRY).get("entries", [])),
        },
        "auxiliaryIndexes": [{
            "governanceTable": "T8",
            "file": FORMULA_RETRIEVAL_INDEX_OUTPUT.name,
            "schemaVersion": formula_retrieval_index["schemaVersion"],
            "sha256": sha256(FORMULA_RETRIEVAL_INDEX_OUTPUT),
            "recordCount": formula_retrieval_index["summary"]["formulaCount"],
        }],
        "buildSummary": {
            "formulaGoverned": formula_catalog["summary"]["governedFormulaCount"],
            "formulaEligible": formula_catalog["summary"]["prescriptionLockEligibleCount"],
            "formulaDoseCompilationEligible": formula_catalog["summary"]["doseCompilationEligibleCount"],
            "formulaCandidatesAwaitingReview": formula_catalog["summary"]["candidateFormulaCount"],
            "formulaEvidenceAdjudicated": formula_catalog["summary"]["evidenceAdjudicatedFormulaCount"],
            "herbStandardNames": herb_catalog["summary"]["standardNameCount"],
            "herbAmbiguousInputs": herb_catalog["summary"]["ambiguousInputCount"],
        },
    }
    write_json(MANIFEST_OUTPUT, manifest)
    dropped_mismatch = formula_catalog["summary"].get("nameCompositionMismatchDropped") or []
    # 章节合抄伪方（collatedChapterDropped）同理：标签是按「一个方」打的，方本身其实是一节多首单方，标签随之失效。
    dropped_chapter = formula_catalog["summary"].get("collatedChapterDropped") or []
    # 被剔除的方带走的人工证候标签裁定。这些是真人逐条做过的工作，随方失效是正确的
    # （方本身组成错配/截断/是章节标题），但必须看得见——本仓库最怕的就是「人工判断静默失效」。
    if dropped_mismatch or dropped_chapter:
        dropped_names = {key.split("@")[0] for key in [*dropped_mismatch, *dropped_chapter]}
        orphaned = sorted({
            compact(row.get("name"))
            for row in read_json(SYNDROME_TAG_ADJUDICATIONS).get("entries", [])
            if compact(row.get("name")) in dropped_names
        })
        if orphaned:
            print(json.dumps({
                "warning": "curated_syndrome_tags_orphaned_by_drop",
                "count": len(orphaned),
                "entries": orphaned,
                "note": "这些方因名实核定或章节合抄核定被整条剔除，其人工证候标签裁定随之失效。"
                        "源表里的行仍在（是人工判断的记录），但不再生效。"
                        "若日后回源核对后恢复该方，这些标签会自动重新生效。",
            }, ensure_ascii=False))
    if dropped_mismatch:
        print(json.dumps({
            "warning": "entries_dropped_name_composition_mismatch",
            "count": len(dropped_mismatch),
            "entries": dropped_mismatch,
            "note": "方名与自身记录组成矛盾，按甲方 2026-08-09 决策整条剔除（连文献证据资格一并去掉）。"
                    "裁定见 tcm-formula-name-composition-adjudications.source.json，只对 mismatched+high 生效。",
        }, ensure_ascii=False))
    restored = formula_catalog["summary"].get("nameCompositionRestored") or []
    if restored:
        print(json.dumps({
            "info": "entries_restored_by_doctor_review",
            "count": len(restored),
            "entries": restored,
            "note": "中医师核定给出通行组成后恢复的条目（甲方 2026-08-09 落地决定）。"
                    "本表只决定组成与题名；剂量边界仍由药典层逐味单独计算，"
                    "毒性/管制药材的自动剂量排除不受影响。",
        }, ensure_ascii=False))
    collated_dropped = formula_catalog["summary"].get("collatedChapterDropped") or []
    if collated_dropped:
        print(json.dumps({
            "info": "entries_dropped_collated_chapter_split",
            "count": len(collated_dropped),
            "entries": collated_dropped,
            "note": "章节题被抽取程序压成单方，已按原文级校勘结论删除（能拆的另立具名子方，不能拆的不收）。"
                    "见 tcm-formula-catalog-collation.source.json 的 removals。",
        }, ensure_ascii=False))
    quarantined = formula_catalog["summary"].get("collatedChapterQuarantined") or []
    if quarantined:
        print(json.dumps({
            "warning": "entries_quarantined_as_collated_chapter",
            "count": len(quarantined),
            "entries": quarantined,
            "note": "结构上与已核定的章节伪方同类（方名带枚举标记的「…方」且组成≥8味），"
                    "但未逐条回源核过，因此**只取消方名与剂量资格、不删除**。"
                    "待回源按章节边界拆分后回填；在此之前它们不会命名处方、不会编译剂量、"
                    "也不会作为证据进入 M03/M04 上下文。",
        }, ensure_ascii=False))
    renamed = formula_catalog["summary"].get("nameCompositionRenamed") or []
    if renamed:
        print(json.dumps({
            "info": "entries_display_name_normalized",
            "count": len(renamed),
            "note": "只改展示名，身份键 name 不动——改身份键会让既有裁定表与归档引用全部悬空。",
        }, ensure_ascii=False))
    neutralized = formula_catalog["summary"]["syndromeTagCuratedNeutralizedCount"]
    if neutralized:
        print(json.dumps({
            "warning": "curated_syndrome_tags_neutralized_by_route_gate",
            "count": neutralized,
            "note": "这些人工裁定行仍在 source 表里，但因下列理由之一不再生效："
                    "主治写明外用途径 / 源书自述不辨证 / 方名是章节题而组成为多方合抄（collated_chapter，"
                    "标签指向的不是任何一张真方）。留着是人工判断的记录，打印出来是为了不让它变成一笔看不见的债。",
        }, ensure_ascii=False))
    print(json.dumps(manifest["buildSummary"], ensure_ascii=False))


if __name__ == "__main__":
    main()
