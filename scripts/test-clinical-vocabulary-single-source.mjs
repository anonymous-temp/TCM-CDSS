// 临床词表单一来源守卫(2026-08-04)。
//
// 这是「再也测不出来这类问题」的机制本体:临床语义判断所需的词表必须来自受治理词表
// (经 build:clinical-vocabulary 生成、由 clinical-vocabulary.ts 读取),代码里**新增**手写
// 中文词表一律在此失败。存量条目登记在 ALLOWLIST 并附审核理由与迁移计划;不在名单上的
// 新增手写词表 = 回归红灯。
//
// 为什么必须用测试强制而不是靠约定:手写表与受治理词表必然漂移,漂移的表现就是一个个临床
// 缺陷(方向判错、人群误伤、等价判 0 分)。逐个修永远修不完——下一个人还会手写下一张表。
// 只有让「新增手写词表」这个动作本身失败,这一类才真正终结。
//
// 判据(只认几乎必然是词表的形态,不误伤文案):
//  A. 模块级 const 的**正则字面量**里含 ≥3 个由 | 分隔的中文候选(典型词表正则);
//  B. 模块级 const 的**数组/Set 字面量**里含 ≥4 个纯中文字符串元素。
// 文案(模板串、返回消息、错误文本)不满足这两种形态,不受限制。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const ROOTS = ["src/lib", "src/app"];
const CJK = "\\u4e00-\\u9fa5";

/**
 * 存量豁免。每条必须写明「为什么现在不能迁」——豁免不是免死金牌,是待办清单。
 * 新增条目需要同时说明为什么该词表无法归入受治理来源。
 */
const ALLOWLIST = new Map([
  ["src/lib/redflag-discriminator-screen.server.ts", "引文写出的病程天数读数（数字或一到十的汉字数 + 天/日/d/周/星期/月）：时间单位的构词形态闭集，只换算天数与判别项的天数界限比，不判任何临床内容（第七十轮，发热持续 5 天及以上的引文核对）。临床字样本身都在 redflag-discriminators.source.json。"],
  ["src/lib/delivered-gate-wording.ts", "闸门与事实层自己写出的系统句式名（原文依据、开方前处置去向、处方前需完成评估…）闭集，只用来在交付时认出本系统的句式并改成临床写法，不判任何临床内容；句式与 clinical-facts、redflag-discriminators 的生成处一一对应（2026-11-28 第六十五轮）。"],
  ["src/lib/consult-opinion.server.ts", "会诊意见 JSON 的字段名（病名、证名、兼证、寒热、虚实、治法…，2026-12-23 第一一四轮）：是提示词里约定的输出键，只用来取字段，不是临床词表，不参与任何临床判定。"],
  ["src/lib/final-consistency-review.server.ts", "定稿前一致性通读（2026-11-22 第五十五轮）给读稿人的草稿字段名（辨病依据、病位、病机链、方义、中成药…）与改写范围白名单：是接口字段的中文标签，不是临床词表，不参与任何临床判定；字段与结构化路径一一对应，改范围只改这两张表。"],
  ["src/lib/herb-powder-route-dose.ts", "《中药学》【用法用量】行文里冲服/吞服/研末/研粉的给药写法形态，只用来认出教材写的一次用量与煎法栏是不是冲服类，用量数值本身来自教材 usage 字段（2026-11-17 第四十九轮）。"],
  ["src/lib/analysis-element-closure.ts", "否定词的形态守卫（无/非/不属/未见/尚无/并非/不是/否认/排除…），闭集，只决定证素字样前面是不是否定写法（与 m03-element-support 同一组，2026-11-15 第四十六轮）。证素与辨证要点取 tcm-analysis-element-closure.source.json 与《中医诊断学》要点表。迁移计划：否定词形态并入 clinical-polarity 的受治理否定词表后改读共享常量。"],
  ["src/lib/m03-analysis-alignment.server.ts", "辨证分析与结论对齐核对（2026-11-14 第四十五轮）：证素词形归并闭集（郁→气滞、瘀→血瘀、积滞→食积，虚/亏/不足/衰作本虚标记）与「支持/故属」这类判断语气标记。证素本身取 tcm-nature-lexicon，这里只把写法归到同一证素，不新增临床判据。迁移计划：词形并入 tcm-nature-lexicon.source.json 的别名列时移出。"],
  ["src/lib/required-precautions.server.ts", "检验项目标签闭集（血糖、指尖血糖、随机血糖、GLU）只用来读本次血糖数值判低血糖（<3.9mmol/L），与 diagnosis-safety 读生命体征标签同类，不判临床语义（2026-11-14 第四十五轮）。迁移计划：建受治理的检验项目标签表时一并移入。"],
  ["src/lib/required-precautions.ts", "规则句覆盖核对字样闭集（肾功能/肾病/肾衰、心衰、血钾…）：只判模型写的注意事项是否已说到规则要求的那一项；要不要写这一项由 diagnosis-safety 的高危边界判据决定（2026-11-14 第四十五轮）。迁移计划：随规则句一起搬到受治理的注意事项表。"],
  ["src/lib/candidate-boundary-text.ts", "知识库人群规则 basis 字段的出处标签形态（中国药典/药典20xx/【注意】），判断这条慎用有没有药典依据，是数据来源格式不是临床术语（2026-11-10 第四十一轮）"],
  ["src/lib/m03-element-support.server.ts", "否定词的形态守卫（无/非/不属/未见/尚无/并非/不是），闭集，只决定证素字样前面是不是否定写法（同 m03-lens-consistency，2026-11-10）"],
  ["src/lib/instruction-record-pool.ts", "说明书字段的整段占位写法（尚不明确/未载明/暂无…）闭集，只用来把占位从风险说明里去掉，不判任何临床内容（2026-11-14 第四十四轮）。迁移计划：说明书解析改读受治理的说明书字段表时一并移入。"],
  ["src/lib/western-basis-authoring.server.ts", "西医依据写作核对的元话语标记（未记录/未见记录/无记录）闭集，只用来拒收讲病历本身的成句，不判临床内容（2026-11-14 第四十四轮）。"],
  ["src/lib/recorded-test-claims.ts", "「尚缺/未查/需完善」这类缺项断言的句式标记，闭集，只认模型写的缺项句形态；检查名本身走 clinical-test-name-groups.source.json（2026-11-10）"],
  ["src/lib/formula-textbook-commentary.ts", "切《方剂学》方解段落的结构标记（沿革句、煎时加姜枣的写法），是教材行文的形态，不是临床术语判据（2026-10-31）"],
  ["src/lib/m03-lens-consistency.server.ts", "否定词的形态守卫（非/不属/未/无…），闭集，只决定一个分句是否算肯定地下诊断（2026-10-31）"],
  ["src/lib/verbatim-quote.ts", "病历栏目名闭集，只用于去掉模型摘录开头抄来的栏目名（2026-10-31）"],
  ["src/lib/diagnosis-safety.ts", "确定性安全层(红旗/危急值)的保守下限词表。它是安全底线而非临床语义判断,且必须独立于任何可被上游数据变更影响的来源——受治理词表若漏收一个急症词,红旗就会静默失效。迁移前需先为安全词表建立带 sourceRef 的独立受治理来源与双向回归钉。"],
  ["src/lib/diagnosis-safety-text.ts", "2026-12-13 从 diagnosis-safety.ts 原样迁出的纯文本判据（不含剂量页的声明句式、风险句的条件/否定/枚举形态、自由文本脱敏的隐私标记），diagnosis-safety.ts 仍从这里读同一份并保留原导出名；医生页面读它而不引入安全闸门。属于上一条同一张保守下限词表的一部分，豁免理由与迁移前提相同，未新增词条。"],
  ["src/lib/clinical-state.ts", "临床状态极性词汇(否认/未见/可能)。属于**语言学**层而非中医术语层,受治理词表不覆盖。待建 tcm-polarity-lexicon.source.json 后迁移。"],
  ["src/lib/clinical-polarity.ts", "同上:极性/否定的语言学词表。"],
  ["src/lib/cdss-vocab.ts", "报告章节标题词表(呈现层锚点),不参与临床判断。"],
  ["src/lib/medicine-clinical-concepts.ts", "中成药临床概念表,已是集中的单一来源文件,形态上等价于受治理词表;待与 build 流程对齐后并入生成物。"],
  ["src/lib/tcm-lineages.ts", "学术流派卡片文案与受控标签,已集中且带来源标注。"],
  ["src/lib/tcm-lineage-codes.ts", "流派标签和别名匹配从 tcm-lineages.ts 原样迁入。由签名显示 F6 对照拆分前的代码和词表。"],
  ["src/lib/diagnosis-prompts.ts", "提示词正文(给模型的规范说明),是文案不是判断词表。"],
  ["src/lib/diagnosis-stage-contract.ts", "结构化合同的驳回码文案与少量结构判据;临床语义部分已改读 clinical-governance-tables 生成物,剩余为文案。迁移需逐条区分,列为下一轮。"],
  ["src/lib/diagnosis-visible-summary.ts", "医生可见正文的渲染文案。"],
  ["src/lib/tcm-knowledge.ts", "知识库读取层的字段名与单位词。"],
  ["src/lib/clinical-facts.ts", "语义事实回补的 schema 字段与文案。"],
  ["src/lib/m02-question-contract.ts", "追问模板文案。"],
  ["src/lib/diagnosis-display-shared.ts", "2026-12-13 前端包拆分：GENERIC_CORE_LABELS（原在 diagnosis-stage-contract）与 NON_STANDARD_SYMPTOM_QUALIFIER（原在 diagnosis-visible-summary）连同所属函数逐字迁出，未新增词，两处原模块改为从此引入。迁移计划：随原文件的词表一起迁入受治理来源。"],
  ["src/lib/m02-plan-parse.ts", "2026-12-13 前端包拆分：追问计划解析的选项判据（LOW_VALUE_QUESTION、UNKNOWN_OPTION 等）连同所属函数从 m02-question-contract 逐字迁出，未新增词，原模块改为从此引入。迁移计划：同 m02-question-contract。"],
  ["src/lib/m04-proposal-compiler.ts", "M04 编译期的结构校验文案。"],
  ["src/lib/history-stated-textbook-disease.ts", "2026-11-08 第三十八轮：既往确诊病对照。行内正则只有主诉的语法结构——主段切分的连接词（括号、伴/兼、合并；由 m03-visit-reason-check 移来，两处共用这一份）、病名前缀「急性/慢性」、病程词（反复/加重/发作…）与时程数字——都不是临床术语；病名、西医对应与定义全部来自教材表。与 clinical-polarity.ts 的极性词同属语言学层；建 tcm-polarity-lexicon.source.json 时一并迁移。"],
  ["src/lib/m03-visit-reason-check.server.ts", "2026-10-25 第十九轮：主诉主段的切分只用一组连接词（括号、伴/伴有、兼/兼有、合并）——是主诉的语法结构（主症在前、伴随在后），不是临床术语，受治理词表不收这类虚词。与 clinical-polarity.ts 的极性词同属语言学层；建 tcm-polarity-lexicon.source.json 时一并迁移。"],
  ["src/lib/incidental-sleep-modification.ts", "2026-10-20 第八轮从 m04-proposal-compiler.ts（已登记）原样移出：「睡眠差随主病而来、不另加安神药」判据的睡眠词、安神词、神志病名闭集；移出是为了让教材加减检索（tcm-textbook-syndromes.ts）与编译器共用同一判据。迁移计划同编译器：并入受治理词表后改读 clinical-vocabulary。"],
  ["src/lib/western-name-evidence-check.server.ts", "改名结果的写法检查（括号、顿号、「或」「可能」「疑似」「待排」等推测语气），不是临床术语；证候字样走受治理的 westernLabelContainsTcmSyndrome。2026-10-19 起另有两组闭集：主诉时长的单位与数词（病程解析）、患者性别不可能有的西医病名标记（妇产科器官与妊娠产褥、男性生殖器官；乳腺不在其中），都只用于西医半的名单与改名，不进安全判断。2026-10-27 起再加一组：成人用了只为儿童制定标准的病名（反复呼吸道感染）时，判断本次有无急性呼吸道感染表现与乏力的两小组症状词，只用于改写这一个病名。"],
  ["src/lib/medicine-candidate-exclusion.ts", "药品剂型与给药途径字样（注射、针剂、单抗、输液；片、胶囊…），是产品形态的封闭集合，不是临床术语判断。"],
  ["src/lib/tcm-diet-plan-contract.ts", "饮食建议里的宜忌指令字样（宜、忌、避免、少食…），用来判断一段话是不是建议的写法检查，不是临床术语。"],
  ["src/lib/tcm-disease-differential-authoring.server.ts", "输出卫生检查：区分要点里不得出现「教材」「原文」「定义为」这类说来源的话，不是临床术语。"],
  ["src/lib/followup-conversation.ts",
    "2026-10-13 新增。三张有限闭集，都不是临床语义判断：① 追问跳过句（调用方跳过按钮发来的固定句，整句匹配）；" +
    "② 急症筛查题表（原样从 m02-question-contract.ts 迁出，题干与阳性/阴性选项是追问模板文案，按「题干+所选选项」逐字成对识别）；" +
    "③ 病历式 symptoms 的中文键名 → 规范槽位（现病史/既往史/过敏史…，以及记经带胎产的键名，是接口字段名不是词表）。"],
  ["src/lib/delivered-surface.ts",
    "2026-10-13 新增。交付面投影：把服务端自己生成的系统句式（净化器与鉴别归一写出的「病历尚未确认X是否存在」等有限闭集）换成临床写法，" +
    "以及诊断名末尾的「病因待查/（症状性）」形态族。匹配对象是本系统自己的输出句式，不对病历或模型自由文本做临床语义判断。"],
  ["src/lib/tcm-textbook-syndromes.ts",
    "2026-10-13 新增。教材对照表的检索与渲染。表本身在 src/data（生成物 + 补充 source.json）；代码里只有主诉常见说法 → 教材节名的" +
    "对照（COMPLAINT_DISEASE_BRIDGE，约 40 个病，只决定取哪几节教材给模型看，不产生诊断）与药名炮制前缀。" +
    "迁移计划：对照表移到 src/data/tcm-textbook-complaint-bridge.source.json 并带教材出处，下一轮做。"],
  ["src/lib/tcm-nondrug-textbook-plan.server.ts",
    "证名末尾「证/型/证候/证型」的构词式守卫（比较教材证型名与已定证名是否同一个证），不是临床词表。"],
  ["src/lib/local-prescription-checks.ts",
    "原 rxaudit.ts 本地核对部分逐字迁入（2026-09-25 灵犀审方删除）。用药否定/局部范围/不详的**语言学**判据与" +
    "字段标签形态（与 clinical-polarity 同类），以及受控具体药名兜底闭集（16 个西药名、3 个日常类别说法）。" +
    "它只决定「现用药能否排除」的待核对提示，表短于实际时结果偏严（多提示人工核对），方向安全。" +
    "待建 tcm-linguistic-lexicon.source.json 与受治理药品主数据后迁出。"],
  ["src/lib/diagnosis-types.ts", "类型定义中的受控枚举字面量(君/臣/佐/使 等),是 schema 不是词表。"],
  ["src/lib/tcm-formula-provenance.ts", "方剂出处解析的结构词(《》括号等)与文案。"],
  ["src/lib/tcm-treatment-projects.ts", "受控治疗项目目录标签,已是集中来源。"],
  ["src/lib/tcm-treatment-capabilities.server.ts", "治疗项目方案文案。"],
  ["src/lib/m03-critical-syndrome.ts", "脱证证名（亡阳、亡阴、气脱、血脱…）与固脱救逆治法的有限闭集，用于把兼证栏里的脱证提为主证（急则治标）；与安全层同性质的保守下限，2026-10-24 第十七轮。"],
  ["src/lib/his-scheme.ts", "HIS 交付载荷的字段与文案。"],
  ["src/lib/prescription-output-safety.ts", "处方正文清洗的结构模式(空白模板残片),是形态判据不是临床词表。"],
  ["src/lib/clinical-warning-tier.ts", "警示分级文案。"],
  ["src/lib/clinical-warning-core.ts", "警示分级文案（2026-12-13 从 clinical-warning-tier.ts 原样迁出，供医生页面不带配伍知识表使用；内容未改）。"],
  ["src/lib/tcm-syndrome-hypothesis.ts", "证候假设层的轴映射;其数据源已是受治理词表,剩余为结构判据。"],
  ["src/lib/tcm-formula-indications.ts", "召回层的结构判据与文案;临床轴已迁至 tcm-formula-axis-score + clinical-vocabulary。"],
  ["src/lib/diagnosis-parse.ts", "sentinel 与章节解析的结构锚点。"],
  ["src/lib/diagnosis-api.ts", "编排层的进度文案与驳回码。"],
  ["src/lib/diagnosis-engine.ts", "客户端流程胶水的文案。"],
  ["src/lib/his-prescription-validation.ts", "HIS 写回校验文案。"],
  ["src/lib/evidence-source-validation.ts", "证据来源白名单(机构名),是来源治理不是临床词表。"],
  ["src/lib/cdss-evidence-context.ts", "证据检索上下文的组装文案。"],
  ["src/lib/controlled-semantic-normalization.ts", "受控术语归一层,其词表本就来自受治理词表。"],
  ["src/lib/controlled-semantic-normalization.server.ts", "同上(服务端)。"],
  ["src/lib/tcm-formula-axis-score.ts", "轴方向侧集合(COLD_SIDE/HEAT_SIDE 等)是受控 nature id 的**英文**闭集,不含中文词表;人群中文词已于 2026-08-04 迁出。"],
  ["src/app/diagnosis/DiagnosisClient.tsx", "前端呈现文案与交互提示。"],

  // ── 语言学层(否定/极性/主语/占位):中医术语词表不覆盖,待建 tcm-linguistic-lexicon.source.json ──
  ["src/lib/clinical-entry.ts", "TODO-迁移:CLINICAL_NEGATION 等否定词。属语言学层,受治理中医术语表不含;待建语言学词表来源后迁移。"],
  ["src/lib/polarity-negation-assist.server.ts", "TODO-迁移:口语否定线索词。同上语言学层。"],
  ["src/lib/prescription-revision.ts", "TODO-迁移:编辑占位符词。语言学/呈现层。"],
  ["src/lib/prescription-revision-core.ts", "TODO-迁移:编辑占位符词。语言学/呈现层（2026-12-13 从 prescription-revision.ts 原样迁出，内容未改）。"],
  ["src/lib/diagnosis-client-guards.ts", "占位符与未生成态判据,呈现层结构判据不是临床词表。"],
  ["src/lib/clinical-output-authority.ts", "AMBIGUOUS_PLAIN_TERMS 是**工程术语**黑名单(前端/后端/权重/槽位),防止内部词汇泄漏到医生正文;与临床词表无关。"],
  ["src/lib/m04-modification-safety.ts", "加减动作句式(加入/加用/新增),语言学层。"],
  ["src/lib/formula-analysis-review.ts",
    "方解审查（2026-09-29）：识别方解里「去某药/以某药易某药/原方/慎/忌」这类说明加减与对照的句式虚词、占位话术与剂量字样。" +
    "药名本身不在这里判——药名识别读受治理药名库（isKnownTcmHerbName）与身份归一（compositionIdentityName），" +
    "剩下的正则只是汉语功能词/动作词，与 m04-modification-safety、tcm-therapy-phrasing 同属语言学层。待建 tcm-linguistic-lexicon.source.json 后与上列 TODO-迁移 项一并迁出。"],
  ["src/lib/record-history-consistency.ts",
    "病历完整性句式（2026-09-29）：「未提及/不详/未提供/未记录」与三类病史（过敏史/用药史/既往史）的主语写法。" +
    "属语言学层，与 clinical-polarity.ts、local-prescription-checks.ts 同类；只做删改、不新增临床内容，" +
    "已记录与否由病历字段本身判定（recordedHistoryFields）。待建语言学词表来源后迁移。"],
  ["src/lib/tcm-disease-differential-normalization.ts",
    "中医病名鉴别归一（2026-09-29）：仅有病名后缀修饰（可能/待排/待鉴别）的词形判据；病名归属读受治理 GB/T 15657 词表" +
    "（resolveTcmDiseaseName）与教材原句对照表（tcm-western-disease-crosswalk.json，逐条带书名行号），不在代码里写病名清单。"],
  ["src/lib/herb-processing-forms.ts",
    "炮制品选择（2026-11-08 第三十七轮）：规则、炮制前缀与方名后缀都在 tcm-herb-processing-forms.source.json（逐条带《中药炮制学》行号）；" +
    "代码里只剩方名「加减/化裁/加味」后缀这一个构词式守卫（与 formula-analysis-review、delivered-surface 同一写法）。属语言学层。"],
  ["src/lib/formula-name-spellings.ts",
    "方名的等价写法（2026-11-21 第五十四轮，原在 tcm-formula-provenance 的 formulaFragmentSpellings，挪出来让方名识别、主治覆盖与锁定查找共用）：" +
    "只有瓜蒌的三种写法（栝蒌/栝楼/瓜蒌）与「汤作丸散」两条方名构词式，属方名书写层，不是临床词表。"],
  ["src/lib/active-bleeding-treatment.ts",
    "活动性出血时的治法与用药规则（2026-11-08 第三十七轮）：治法项里的活血/化瘀/逐瘀/破血一类动词（原在 tcm-formula-provenance，挪来与治法过滤共用一处），" +
    "是治法表述的动宾构词，与 tcm-therapy-phrasing 同属语言学层；活血化瘀药名单取自 tcm-herb-function-categories.json，不在代码里列。"],
  ["src/lib/m04-modification-fit.server.ts",
    "随证加减核对（2026-11-08 第三十七轮）：条件句的外壳（若/兼/伴…前缀、较甚/明显…后缀）是汉语功能词，与 tcm-therapy-phrasing 同属语言学层；" +
    "病机词表在 tcm-modification-relevance.source.json（mechanismHalvesNotFindings）。症状本身不在代码里列，按病历原文比对。"],
  ["src/lib/tcm-therapy-phrasing.ts",
    "治法表述归一层。命中的是**语气虚词**（兼以/佐以/为主/为法）与繁简字对——汉语功能词，" +
    "GB/T 16751.3 里本来就没有也不该有，与 clinical-polarity.ts 同属语言学层。" +
    "该层的**临床**部分刻意没有写成词表：疗效目标词（止痛/止呕/退黄…）原为 27 词手写白名单，" +
    "已改为数据驱动——判据是「剥掉尾部两三字后能否命中受治理表」，能命中即说明剩余部分本身" +
    "是受控治法、被剥掉的是目的而非治法本体。这样既无需手写清单，也随受治理表一起演进。" +
    "待建 tcm-linguistic-lexicon.source.json 后与上列 TODO-迁移 项一并迁出。"],

  // ── 结构/呈现锚点:判据是文本形态而非临床语义 ──
  ["src/lib/customer-evidence.ts", "证据行标签锚点(证据依据/来源依据…),解析结构不是临床词表。"],
  ["src/lib/result-display-policy.ts", "风险呈现分级的文案模式。"],
  ["src/lib/clinical-governance-tables.ts", "本身即受治理生成物(clinical-governance-static-tables)的读取层,其词表来自生成物;文件内剩余为结构判据。"],
  ["src/lib/followup-safety-net.ts", "随访动作词(复诊/急诊/转诊)。属临床动作而非证候术语;待受治理疗法词表补充动作维度后迁移。"],
  ["src/lib/clinical-evidence-display.ts",
    "呈现层的「可鉴别四诊事实」排序启发式。原样迁自 DiagnosisClient.tsx(该文件以「前端呈现文案」豁免在册)——" +
    "2026-08-10 上提到 lib 是为了让 Markdown 与 HIS 两个出口消费同一个谓词,词表内容一字未改。" +
    "它**不创造也不判断**任何临床事实:输入只能是已签名载荷里已经选定的事实,输出只是这些事实的排序与去重。" +
    "漂移的后果止于「哪条依据排在前面」,不改变任何结论。待建呈现层词表来源后与 DiagnosisClient 条目一并迁出。"],
  ["src/lib/emergency-clearance-contract.ts",
    "急症排查确认的**客观证据模态词**(心电图/复测/转诊交接…)。与 followup-safety-net 的动作词同类:" +
    "它判断的是「医生这句留痕有没有指向一件做过的事」,不对患者做任何临床判断,也不参与证候/方药语义。" +
    "刻意与受治理词表**解耦**的理由与 diagnosis-safety.ts 相同——这是安全边界:该表短于实际时结果偏严" +
    "(不解除急诊约束),而上游数据变更绝不能让它变松。待与安全词表一并建立带 sourceRef 的独立受治理来源。"],
  ["src/lib/herb-target-contract.ts", "君臣佐使等 schema 枚举字面量,不是可漂移词表。"],

  // ── 真正的中医术语层:已确认待迁移,列入下一轮 ──
  ["src/lib/herb-decoction-rules.ts", "TODO-迁移:煎服法词(先煎/后下/另煎/包煎)。应建 tcm-decoction-method.source.json 归口。"],
  ["src/lib/local-patent-medicine-candidates.ts", "TODO-迁移:中成药剂型后缀(片/胶囊/颗粒…)。应从受治理中成药目录的 dosageForm 字段派生。"],
  ["src/lib/tcm-formula-contraindications.ts", "TODO-迁移:TCM_AFFIRMED_STATE_TERMS(小便不利/饥而不欲食…)是古方主治状态词,应并入受治理证候/症状词表。"],
  ["src/lib/tcm-seasonal-care.ts", "二十四节气边界表(小寒/大寒/立春…)是历法常量,不随临床数据变化;其病性词已从 nature 词表读取(见 GOVERNED_NATURE_ENTRIES)。"],
  // tcm-constants.ts 已于 2026-08-13 删除（全仓零引用的死模块，TONGUE_TAGS 等从未被消费）。
  ["src/lib/tcm-classic-inference.ts", "TODO-迁移:与 tcm-formula-contraindications 同源的古方主治状态词表(两处重复正是漂移风险的证据),应一并并入受治理症状词表。"],
  ["src/lib/tcm-classic-evidence.server.ts", "经典方运行时同名药材消歧串(百合|合欢),是解析消歧不是临床判断词表。"],
  ["src/lib/tcm-followup-dimensions.ts", "六维随访问句模板(睡眠/食欲/大便…),是**问诊文案**不是判断词表:它只用于生成给医生看的随访问题,不参与任何语义匹配。"],

  // ── 2026-08-12 打开内联正则检测后新增的一批。逐条读过内容后按性质登记 ──────────────
  // 这批与上面几类同源，只是此前写成内联表达式、A/B 两条判据都看不见。
  ["src/lib/clinical-fact-source.ts",
    "病历**传输格式**的段落标题前缀（`现病史：`『舌象：』…）。它判的是「这一行有没有字段标题」，" +
    "不是临床语义；同一组标题由 diagnosis-safety 的 trustedInputText 逐行写出，两处同源维护。"],
  ["src/lib/clinical-terminology.ts", "诊断名的**修饰语**前缀（慢性/急性/原发性/一期…）与病名归一形态判据，属术语规范化层，不判临床事实。"],
  ["src/lib/diagnosis-stream-safety.ts", "流式净化的**剂量与煎服法字面形态**锚点（数值+单位、水煎服/冲服），是文本形态判据。"],
  ["src/lib/evimed-guide.ts", "外部证据接口的**返回体结构**锚点（批准文号形态、占位题名、章节标题）。方名串用于定位检索结果段落，不做临床判断。"],
  ["src/lib/formula-discrimination-guard.ts", "方名**后缀**剥离（加减/加味/化裁），是方名归一不是证候判断。"],
  ["src/lib/formula-syndrome-consistency.ts", "同上：方名后缀剥离，供受治理目录查名。"],
  ["src/lib/icd10-diagnosis-coding.server.ts", "诊断文本的**前后缀**清洗（『西医诊断：』前缀、『待排』后缀），编码前的字符串归一。"],
  ["src/lib/m02-question-review.server.ts", "追问复核的**语法**判据（存在/否认/是否…），语言学层，与 clinical-polarity 同类。"],
  ["src/lib/m04-deterministic-fallback.ts", "兜底文案里的妊娠人群与『依据不足』占位判据，人群词应随受治理人群表迁移（与 clinical-entry 同批 TODO）。"],
  ["src/lib/medicine-candidate-planner.server.ts", "中成药**剂型后缀**（片/胶囊/颗粒…），与 local-patent-medicine-candidates 同一条 TODO：应从受治理目录 dosageForm 派生。"],
  ["src/lib/phi-sanitizer.ts", "PHI 去标识的**职业类别**词。它服务于脱敏而非临床判断；表短于实际时结果偏严（多脱敏一点），方向安全。"],
  ["src/lib/prescription-regimen-contract.ts", "服法与复诊节点的**数量/时间字面形态**（每日N剂、第N天复诊），结构解析。"],
  ["src/lib/medication-label-usage.ts",
    "说明书『用法用量』的**给药途径与频次格式解析**（外用/滴眼/每N小时一次等）。输出必须逐字来自同一说明书原文，" +
    "不判断患者适应性、证候或药物选择；与 prescription-regimen-contract、diagnosis-stream-safety 同属文本结构锚点。"],
  ["src/lib/patient-relevant-medication-risk.ts",
    "说明书特殊人群条款删除不适用成员后，对『禁用/慎用/医师指导下使用』这种**失去主语的动作残句**做格式清理。" +
    "患者生育状态与人群词均来自受治理 clinical-state/clinical-vocabulary，本正则不判定任何人群或风险。"],
  ["src/lib/tcm-treatment-clinician-view.ts",
    "医生端中医项目 DTO 的**排程数字格式与后台治理话术净化**。临床项目准入、穴位和禁忌仍来自受治理项目对象；" +
    "这些表达式只决定完整结构化内容如何呈现，不创造诊断、治法或项目推荐。"],
  ["src/lib/tcm-acupoints.ts", "特定穴类别名（五输穴/合穴/输穴…）——腧穴目录自带的分类字段取值，属目录结构不是判断词表。"],
]);

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

// A: const X = /…中文|中文|中文…/ —— 三个及以上中文候选的正则
const VOCAB_REGEX = new RegExp(
  `^\\s*(?:export\\s+)?const\\s+\\w+[^=\\n]*=\\s*/[^/\\n]*[${CJK}]+[^/\\n]*\\|[^/\\n]*[${CJK}]+[^/\\n]*\\|[^/\\n]*[${CJK}]+`,
  "m",
);
// B: const X = ["中文","中文","中文","中文"…] / new Set([...]) —— 四个及以上纯中文元素
const VOCAB_ARRAY = new RegExp(
  `^\\s*(?:export\\s+)?const\\s+\\w+[^=\\n]*=\\s*(?:new\\s+Set\\s*\\(\\s*)?\\[[^\\]]*(?:"[${CJK}]{1,10}"|'[${CJK}]{1,10}')[^\\]]*(?:,[^\\]]*(?:"[${CJK}]{1,10}"|'[${CJK}]{1,10}')){3,}`,
  "m",
);

// C: 内联正则 —— 不写成 const、直接嵌在表达式里的中文候选表（2026-08-12）。
//
// 甲方线上实测①：红旗证据 chips 只印「恶心、呕吐」，漏掉「爆裂样」「数秒达峰」「颈项僵硬」。
// 那条判据是写在 `value.match(/突发…(?:最剧烈|爆炸样|雷击样)…头痛|(?:恶心|呕吐)|…/g)` 里的
// **内联**正则——A 判据要求 `const X = /…/` 的模块级常量形态，看不见它。
// 手写词表的危害与它写成什么形态无关，判据不该被形态绕开。
const INLINE_VOCAB_REGEX = new RegExp(
  `(?:^|[=(,:!&|?[{;]|=>|\\breturn\\b|\\.(?:test|match|replace|replaceAll|split|search|exec)\\()\\s*` +
  `(/(?![*/])(?:[^/\\\\\\n]|\\\\.)*[${CJK}](?:[^/\\\\\\n]|\\\\.)*/[gimsuy]*)`,
  "g",
);
const INLINE_ALTERNATION = new RegExp(`[${CJK}][^|/\\n]*\\|[^|/\\n]*[${CJK}][^|/\\n]*\\|[^|/\\n]*[${CJK}]`);

function strippedComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((line) => line.replace(/(^|[^:"'`\\])\/\/.*$/, "$1"))
    .join("\n");
}

function inlineVocabularyHits(source, truncate = true) {
  const found = [];
  const text = strippedComments(source);
  INLINE_VOCAB_REGEX.lastIndex = 0;
  let match;
  while ((match = INLINE_VOCAB_REGEX.exec(text))) {
    if (INLINE_ALTERNATION.test(match[1])) found.push(truncate ? match[1].slice(0, 120) : match[1]);
  }
  return found;
}

// 结构/隐私表达式的原样迁移登记：仅豁免已核对的完整表达式序列，绝不豁免整个新文件。
// 指纹含完整正则（不限诊断显示的前120字）及顺序/数量；新增、改写、复制条目都会重新报错。
// 来源在 2026-09-10 经 git show 逐条包含校验；这些模式未新增临床词表，也不参与诊断。
const MIGRATED_STRUCTURAL_INLINE = new Map([
  ["src/lib/browser-case-persistence.ts", {
    count: 9, sha256: "287c2398d0a98e73aaa0a58dfd2efe671d28c1698352118cb8717764498c4bd7",
    origin: "86ae3123^:src/lib/diagnosis-engine.ts",
    reason: "86ae3123 原样迁移的姓名/准标识符脱敏与脱敏标记保护；2026-09-10 删除覆盖共享关系姓名判据的旧回调及标签正则，余下9条原样保留。属隐私字段和终态标记的结构守卫；完整PHI链路回归验证两侧，待隐私结构来源统一后迁出。",
  }],
  ["src/lib/followup-display-state-core.ts", {
    count: 2, sha256: "b20fdde2ae7a8006cb195840fd7ba1b9354bca07e35e757b23766caf02968e54",
    origin: "86ae3123^:src/app/diagnosis/DiagnosisClient.tsx",
    reason: "86ae3123 原样迁移的旧自动审方状态文案回读；为兼容旧无机器状态标记的报告，不判断患者临床事实。待旧文案兼容路径退役后删除。" +
      "2026-12-13 随状态转换主体从 followup-display-state.ts 迁入本文件（服务端与医生页面共用同一段代码），两条表达式原样未动、指纹不变。",
  }],
  ["src/lib/markdown-stream-content.ts", {
    count: 1, sha256: "70dd2bca8d674b70771e4167447929df0ee7bc043d5ac479a8d1f7c1b7976553",
    origin: "f6e68342^:src/lib/diagnosis-engine.ts",
    reason: "f6e68342 原样迁移的循证/参考章节标题去重；为Markdown章节锚点，不是临床词表。待统一章节结构来源后迁出。",
  }],
]);

function matchesMigratedStructuralInline(rel, source) {
  const entry = MIGRATED_STRUCTURAL_INLINE.get(rel);
  if (!entry) return false;
  const literals = inlineVocabularyHits(source, false);
  return literals.length === entry.count &&
    createHash("sha256").update(JSON.stringify(literals)).digest("hex") === entry.sha256;
}

for (const [rel, entry] of MIGRATED_STRUCTURAL_INLINE) {
  assert.ok(entry.origin && entry.reason, `${rel} 的迁移登记必须保留来源和迁移计划`);
  const source = fs.readFileSync(rel, "utf8");
  assert.equal(matchesMigratedStructuralInline(rel, source), true, `${rel} 的已登记结构表达式发生变化，需重新核对治理来源`);
  assert.equal(matchesMigratedStructuralInline(rel, `${source}\nconst newClinicalTerms = /新增临床甲|新增临床乙|新增临床丙/;`), false,
    "迁移登记不能豁免新加入的临床词表");
  const first = inlineVocabularyHits(source, false)[0];
  assert.equal(matchesMigratedStructuralInline(rel, source.replace(first, first.replace("/", "/(?:新增临床甲|新增临床乙|新增临床丙)|"))), false,
    "既有表达式的修改必须使迁移指纹失效");
}

const offenders = [];
for (const root of ROOTS) {
  if (!fs.existsSync(root)) continue;
  for (const file of walk(root)) {
    const rel = file.replace(`${process.cwd()}/`, "");
    if (ALLOWLIST.has(rel)) continue;
    const source = fs.readFileSync(file, "utf8");
    const hitRegex = VOCAB_REGEX.test(source);
    const hitArray = VOCAB_ARRAY.test(source);
    const inline = inlineVocabularyHits(source);
    if (hitRegex || hitArray) {
      offenders.push({ rel, form: hitRegex ? "regex-vocabulary" : "array-vocabulary" });
    } else if (inline.length > 0 && !matchesMigratedStructuralInline(rel, source)) {
      offenders.push({ rel, form: `inline-regex-vocabulary ×${inline.length}：${inline[0]}` });
    }
  }
}

assert.deepEqual(
  offenders, [],
  `发现新增的代码内手写临床词表(必须改走受治理来源):\n${offenders.map((o) => `  ${o.rel} [${o.form}]`).join("\n")}\n` +
  `修法:把词表放进 src/data/*.source.json(带 basis 与 sourceRef),在 scripts/build-clinical-vocabulary.mjs 里生成,` +
  `运行时经 src/lib/clinical-vocabulary.ts 读取。若确实无法归入受治理来源,在本文件 ALLOWLIST 登记并写明原因与迁移计划。`,
);

// ── 安全呈现面：不受任何豁免（2026-08-12）──────────────────────────────────────
//
// 上面那张 ALLOWLIST 把 DiagnosisClient.tsx 整个文件以「前端呈现文案」为由豁免了。
// 但甲方①那条正则**不是文案**，它是一道决定「医生看不看得到某条红旗证据」的临床筛选器：
// 病历写「突然出现剧烈头痛，呈爆裂样…颈项僵硬」，它只印出「恶心、呕吐」，
// 而且一旦命中任意片段就整体丢弃完整原话。危害发生在**急诊转诊卡片**这一屏上。
//
// 所以在按文件的判据之外，另立一条按**函数**的判据：决定红旗/急症证据呈现内容的这几个
// 构建函数，函数体内一个中文候选正则都不许有。豁免表管不到这里——文件可以因为满是文案
// 而被豁免，但这几个函数不行。
const SAFETY_PRESENTATION_BUILDERS = [
  ["src/app/diagnosis/DiagnosisClient.tsx", "buildEmergencyPresentation"],
];

function functionBodyOf(source, name) {
  const start = source.search(new RegExp(`(?:export\\s+)?function\\s+${name}\\s*\\(`));
  if (start < 0) return null;
  const open = source.indexOf("{", start);
  if (open < 0) return null;
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, index + 1);
    }
  }
  return null;
}

const safetyOffenders = [];
for (const [rel, name] of SAFETY_PRESENTATION_BUILDERS) {
  const source = strippedComments(fs.readFileSync(path.join(process.cwd(), rel), "utf8"));
  const body = functionBodyOf(source, name);
  assert.ok(body, `找不到安全呈现面构建函数 ${rel}#${name}——它被改名或删除了，本条判据会静默失效`);
  for (const hit of inlineVocabularyHits(body)) safetyOffenders.push(`${rel}#${name}：${hit}`);
  // 模块级常量形态同样不许（把词表挪到函数外再引进来，等于换个地方写）。
  if (VOCAB_REGEX.test(body) || VOCAB_ARRAY.test(body)) safetyOffenders.push(`${rel}#${name}：模块级形态的候选表`);
}
assert.deepEqual(
  safetyOffenders, [],
  `安全呈现面里出现了手写中文候选表——医生看到哪条红旗证据不得由关键词表决定：\n  ${safetyOffenders.join("\n  ")}\n` +
  `红旗证据应原样呈现规则/语义分诊**实际匹配到的原话**（按分句切分即可），不做关键词抽取。`,
);

// 生成物自检:任一维度塌成 0 说明生成器或上游词表坏了,不能静默通过。
const { createJiti } = await import("jiti");
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` } });
const vocab = await jiti.import("../src/lib/clinical-vocabulary.ts");
const counts = vocab.clinicalVocabularyCounts();
for (const key of ["locations", "natures", "syndromeAxes", "population_maternal", "population_obstetric", "population_pediatric", "population_geriatric", "population_broad"]) {
  assert.ok((counts[key] || 0) > 0, `派生词表维度 ${key} 为空——生成器或上游受治理词表异常`);
}
assert.ok(counts.syndromeAxes > 1000, `证候轴映射仅 ${counts.syndromeAxes} 条,远低于受治理词表规模,疑似生成异常`);

// 迁移正确性:人群口径必须保持「宽 maternal ⊋ 严格 obstetric」,否则冲突减分会误伤通用经典方。
const maternal = new Set(vocab.populationScopeForms("maternal"));
const obstetric = vocab.populationScopeForms("obstetric");
assert.ok(obstetric.length > 0 && obstetric.every((form) => maternal.has(form)),
  "胎产严格口径必须是妇产宽口径的子集(OBST-01 的前提)");
assert.ok(maternal.size > obstetric.length, "宽口径必须真包含严格口径,否则两者等价、减分会误伤性别中立经典方");

// 轴分解可用性:受治理词表自带的分解必须真的能用(这正是各模块手写映射时重复造的轮子)。
const axes = vocab.governedSyndromeLabelAxes("心脾两虚证");
assert.ok(axes.locations.length + axes.natures.length > 0, "常见复合证候必须能分解出轴");

// 性能守卫 + 行为 oracle：线上候选方循环曾在每次调用时扫描 5k+ syndromeAxes，单核长期满载。
// 生产实现必须按短标签枚举子串查表；以下暴力算法只留在测试里，逐项证明优化前后最长命中语义一致。
const clinicalVocabularySource = fs.readFileSync(path.join(process.cwd(), "src/lib/clinical-vocabulary.ts"), "utf8");
const axesFunctionBody = functionBodyOf(clinicalVocabularySource, "governedSyndromeLabelAxes");
assert.ok(axesFunctionBody, "找不到 governedSyndromeLabelAxes，性能守卫会静默失效");
assert.doesNotMatch(
  axesFunctionBody,
  /Object\.entries\(VOCAB\.syndromeAxes\)/,
  "governedSyndromeLabelAxes 不得在请求热路径全量扫描 syndromeAxes",
);

const derivedVocabulary = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "src/data/clinical-vocabulary-derived.json"), "utf8"),
);
function bruteSyndromeLabelAxes(label) {
  const value = String(label || "").trim();
  if (!value) return { locations: [], natures: [] };
  const exact = derivedVocabulary.syndromeAxes[value];
  if (exact) return { locations: [...exact.locations], natures: [...exact.natures] };
  let bestLength = 0;
  const locations = new Set();
  const natures = new Set();
  for (const [form, candidateAxes] of Object.entries(derivedVocabulary.syndromeAxes)) {
    if (form.length < 2 || form.length < bestLength || !value.includes(form)) continue;
    if (form.length > bestLength) {
      bestLength = form.length;
      locations.clear();
      natures.clear();
    }
    for (const id of candidateAxes.locations) locations.add(id);
    for (const id of candidateAxes.natures) natures.add(id);
  }
  if (locations.size > 0 || natures.size > 0) return { locations: [...locations], natures: [...natures] };
  return { locations: vocab.governedLocationIdsIn(value), natures: vocab.governedNatureIdsIn(value) };
}

const syndromeForms = Object.keys(derivedVocabulary.syndromeAxes);
const sampleStep = Math.max(1, Math.floor(syndromeForms.length / 128));
const sampledForms = syndromeForms.filter((_, index) => index % sampleStep === 0).slice(0, 128);
const oracleLabels = ["", "unmapped-label"];
for (let index = 0; index < sampledForms.length; index += 1) {
  const form = sampledForms[index];
  const peer = sampledForms[(index * 37 + 11) % sampledForms.length];
  oracleLabels.push(form, `prefix-${form}-suffix`, `prefix-${form}-middle-${peer}-suffix`);
}
for (const label of oracleLabels) {
  assert.deepEqual(
    vocab.governedSyndromeLabelAxes(label),
    bruteSyndromeLabelAxes(label),
    `优化后的证候轴最长匹配必须与旧算法一致：${label}`,
  );
}

console.log(JSON.stringify({ scannedRoots: ROOTS, allowlisted: ALLOWLIST.size, offenders: offenders.length, ...counts }));
