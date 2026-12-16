// 确定性安全层的纯文本判据与自由文本脱敏（不读病例状态、不读任何知识表）。
//
// 2026-12-13 前端减重第五步：下面三组函数原样迁自 diagnosis-safety.ts（函数体一字未改），该文件照旧导出同名符号。
// 迁出的原因：医生页面在渲染与导出路径上同步用到它们（不含剂量页识别、风险行极性、报告导出脱敏），
// 而 diagnosis-safety.ts 连同安全闸门的规则表不再进浏览器。两边读的是这一份实现，不是两份。
//   1. 不含剂量处方页的机器标记、声明句清单与识别判据；
//   2. 风险行是否为否定/枚举/条件式兜底句（不是当前风险）；
//   3. 发往外部临床服务或导出前的自由文本脱敏（scrubPhi）。
import { boundedStringMemo } from "./pure-memo";
import { shouldRedactNarrativeNameCandidate, scrubQuasiIdentifierText, scrubRecordHeaderName, scrubRelationPrefixedName, scrubSubjectPrefixedName } from "./phi-sanitizer";

// 展示层与 HIS 层判定“本轮是安全降级的非剂量结果”的唯一依据，必须与 diagnosis-safety.ts 实际输出的正文同源。
// 历史故障 b04fe65 只改了正文措辞（“不展示剂量级候选方药”→“不展示包含具体用量的候选方药”），
// 三处判定仍在匹配旧措辞，于是每一次安全降级都被误判为“候选方药本次未完整生成”的生成失败，
// 服务端写好的降级原因与下一步动作被整段丢弃。新增或改写降级正文时必须同步本列表。
/** 非剂量处方页的机器可读标记。服务端渲染时写入，医生不可见，不随文案措辞漂移。 */
export const NON_DOSE_PRESCRIPTION_MARKER = "<!-- CDSS_NON_DOSE_PRESCRIPTION -->";

export const NON_DOSE_PRESCRIPTION_DECLARATIONS = [
  "当前不展示包含具体用量的候选方药",
  // 历史措辞：已保存/已恢复的旧病例仍可能携带，判定必须继续认得。
  "不展示剂量级候选方药",
  "不生成中药饮片剂量",
  "当前未满足剂量级候选处方",
] as const;

/**
 * 机器可读标记优先于文案匹配。
 *
 * 这两者本该是同一件事的两种表达，实际却各写各的：非剂量页由服务端渲染时会嵌入
 * `<!-- CDSS_NON_DOSE_PRESCRIPTION -->` 标记，而本判据只认上面那张**手写文案清单**。
 * m04-deterministic-fallback 的确定性兜底页（M03 已锁定方剂基准组成 + 逐味药典剂量区间 +
 * 特殊人群提醒）带了标记、也写了自己的声明句「上表剂量区间为药典边界而非本例建议量」，
 * 但那句从未登记进清单，于是判据返回 false —— 客户端 `expectedNonDoseLimitedPrescription`
 * 随之为 false，整页被当成合同不完整丢弃，替换成「本次未形成可核验的完整药味与剂量」并报错。
 * **该功能的立项理由就是消灭空白页，结果它自己产出的页在生产上从未出厂过。**
 * 而「重新生成」按钮打的是同一条确定性路由，必然再败。
 *
 * 因此判据改为标记优先：标记由服务端渲染时写入、医生不可见、不随文案措辞漂移，
 * 是比中文句子更可靠的事实来源。文案清单保留，用于兼容不带标记的历史快照。
 * 客户端另有一道「正文不得出现具体克数」的独立校验，标记优先不会绕过它。
 */
export function isNonDosePrescriptionText(text: string | undefined): boolean {
  if (!text) return false;
  if (text.includes(NON_DOSE_PRESCRIPTION_MARKER)) return true;
  return NON_DOSE_PRESCRIPTION_DECLARATIONS.some((declaration) => text.includes(declaration));
}

export function isConditionalSafetyNetRiskLine(line: string): boolean {
  const text = line.trim().replace(/\s+/g, "");
  if (!text) return false;
  if (/(?:患者须知|用药须知|健康宣教|随访|观察指标|触发处置|安全性观察|红旗症状|红旗预警).{0,80}(?:如|若|一旦|当|出现|发生|新发|突发|急性|加重|无效|未解除)/.test(text)) {
    return true;
  }
  if (/(?:如|若|一旦|当).{0,120}(?:出现|发生|新发|加重|无效|未解除).{0,120}(?:请|应|需|建议|立即|及时|就医|转诊|急诊|暂停|停止|复评|复核|处理)/.test(text)) {
    return true;
  }
  if (/(?:出现|发生|新发|加重|无效|无改善|未解除).{0,100}(?:时|则).{0,80}(?:请|应|需|建议|立即|及时|就医|转诊|急诊|暂停|停止|复评|复核|处理)/.test(text)) {
    return true;
  }
  return /(?:转诊指征|推荐科室|紧急程度).{0,80}(?:出现红旗|出现.*急诊|突发|急性|按主诉|常规随访)/.test(text);
}

export function isRiskLineNegatedOrEnumerative(line: string): boolean {
  return /(未见|未提示|未发现|无明确|暂无|没有|否认|排除|不提示|不构成|低风险|未命中|暂不需要|不需要|无需|仅为枚举|风险分级|低风险\s*\/\s*需关注\s*\/\s*高风险|强提示\s*\/\s*一般提示|强提示\s*\/\s*一般提示\s*\/\s*(?:信息不足提示|待补充信息后再评估))/.test(line) ||
    isConditionalSafetyNetRiskLine(line);
}

export function scrubPhi(text: string, patientName = ""): string {
  return patientName ? scrubPhiUncached(text, patientName) : scrubPhiCached(text);
}
/** 不带患者姓名时只取决于这段文字；同一份病历与辨证结果一次推理里要脱敏好几遍。 */
const scrubPhiCached = /* @__PURE__ */ boundedStringMemo((text: string) => scrubPhiUncached(text, ""), 1_500);

function scrubPhiUncached(text: string, patientName: string): string {
  text = scrubRecordHeaderName(text, "[已脱敏]");
  // 「本例赵敏既往有高血压」这条原是行内正则、且没有姓氏正向判定，实测吃掉临床文本
  // （本例患儿 / 该患者既往 / 病人自诉）。收敛到共享谓词，见 phi-sanitizer 注释。
  text = scrubSubjectPrefixedName(text, "[已脱敏]");
  // 「家属王强代述病情」同理：原行内规则无姓氏判定，误吃「患者自诉头痛」的同时漏掉「代述/签字」。
  text = scrubRelationPrefixedName(text, "[已脱敏]");
  let next = text;
  if (patientName) next = next.replaceAll(patientName, "[已脱敏]");
  return scrubQuasiIdentifierText(next
    .replace(
      /((?:姓名|患者|家属|联系人|陪同者|监护人)\s*[:：]?\s*)[\u3400-\u9fff]{1,20}[·•][\u3400-\u9fff·•]{1,30}(?=\s*[,，；;。\s]*(?:男|女|\d{1,3}\s*岁|电话|手机|就诊|来诊|入院|出院|诉|称|反映|表示))/g,
      "$1[已脱敏]",
    )
    .replace(/(?:姓名|患者|家属|联系人|陪同者|监护人)\s*[:：]?\s*[A-Z][A-Za-z'-]{1,30}(?:\s+[A-Z][A-Za-z'-]{1,30}){1,3}/g, (match) => {
      const label = match.match(/^(姓名|患者|家属|联系人|陪同者|监护人)/)?.[1] || "人员";
      return `${label}：[已脱敏]`;
    })
    .replace(/(^|[；;。\n]\s*)([A-Z][A-Za-z'-]{1,30}(?:\s+[A-Z][A-Za-z'-]{1,30}){1,3})(?=\s*(?:昨夜|今日|今晨|近日|近\d|来诊|就诊|入院|出院|自述|反映|称|表示|出现|发生|患|失眠|头痛|头晕|胸痛|腹痛|发热|咳嗽|心悸))/g, "$1[已脱敏]")
    .replace(/(^|[；;。\n]\s*)([A-Z][A-Za-z'-]{1,30}(?:\s+[A-Z][A-Za-z'-]{1,30}){1,3})(?=\s*[\u4e00-\u9fa5])/g, "$1[已脱敏]")
    .replace(/姓名\s*[:：]?\s*[^，；。\n]+/g, "姓名：[已脱敏]")



    // 临床字段标签之后的词不是姓名(2026-08-05)。
    //
    // 本分支按「姓氏字 + 1–2 字 + 叙述动词」判姓名。中文病历里这个形态与临床术语大面积撞车:
    // 「主诉：周身出现块状皮疹」的「周身」——周在姓氏表、身是 1 字、出现在动词表——被整体抹成
    // 脱敏标记。20 例线上语料实测 13 例在**送模型之前**就丢了临床事实,而模型看不到的事实,
    // 后面每一层都补不回来:病位判为空、病机链缺节点、西医支持依据只剩半句病历原文。
    //
    // 临床标签保留既有位置语义；裸字段值由共享姓名消歧函数使用受治理术语与有限构词判断。
    // 当前疾病词表已经收载黄疸、干呕，不能再以“没有词表”为由把所有无标签双字姓名放过。
    // 高置信形态一条未动:显式姓名标签、某字名、姓氏+人口学邻接(，男/女/NN岁)、电话/证件/地址。
    // 真实姓名的叙述形态(「张三昨夜失眠」)不带临床标签前缀,仍然照常脱敏(见 test:clinical-grounding)。
    // 前缀组里的「病人/患儿/本例/病例」（2026-10-13）：这四个标签此前只走 scrubSubjectPrefixedName，而它用的是
    // phi-sanitizer 那张较短的姓氏表——「病人经伟有高血压」「病人平芳…」「病人充磊…」三个姓原样留存。
    // 让它们与「患者」一样落到本分支，用同一张姓氏表判；受治理词形照常豁免（病人经常头痛）。
    .replace(/(^|[，,。\s]|[；;](?!\s*$)|(?<!(?:主诉|现病史|既往史|个人史|家族史|婚育史|月经史|过敏史|用药史|四诊|望诊|闻诊|问诊|切诊|症见|刻下|查体|体格检查|舌象|脉象|舌|脉|辅助检查|检查|诊断|治法|治则)\s*)[:：]|患者|病人|患儿|本例|病例|家属|联系人|陪同者|监护人)((?:欧阳|司马|上官|诸葛|[赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜戚谢邹喻柏水窦章云苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳鲍史唐费廉岑薛雷贺倪汤滕殷罗毕郝邬安常乐于时傅皮卞齐康伍余元卜顾孟平黄和穆萧尹姚邵湛汪祁毛禹狄米贝明臧计伏成戴谈宋茅庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾路娄危江童颜郭梅盛林刁钟徐邱骆高夏蔡田樊胡凌霍虞万支柯昝管卢莫经房裘缪干解应宗丁宣贲邓郁单杭洪包左石崔吉龚程邢裴陆荣翁荀羊惠甄曲封芮储靳汲邴糜松井段富巫乌焦巴弓牧隗山谷车侯宓蓬全郗班仰秋仲伊宫宁仇栾暴甘厉戎祖武符刘景詹束龙叶幸司韶黎乔苍双闻莘党翟谭贡劳姬申扶堵冉宰郦雍却璩桑桂濮牛寿通边扈燕冀郏浦尚农温别庄晏柴瞿阎充慕连茹习宦艾鱼容向古易慎戈廖庾终暨居衡步都耿满弘匡国文寇广禄阙东欧沃利蔚越夔隆师巩厍聂晁勾敖融冷辛阚那简饶空曾沙乜养鞠须丰巢关蒯相查后荆红游竺权逯盖益桓公肖付闫覃岳兰涂蒙牟卓佟苟隋商丛佘池苑邝官胥栗楚鄢谌粟冼蔺楼仝郜帅屠练漆卿索晋邸敬朴])[\u4e00-\u9fa5]{1,2})(?=(?:近|昨|今|因|诉|称|反映|表示|出现|发生|患|有|于|睡|入睡|失眠|头痛|头晕|胸痛|腹痛|发热|咳嗽|心悸|就诊|来诊))/g, (match, prefix: string, candidate: string, offset: number, whole: string) =>
      // 第四、五个实参是回调的偏移与全文：方义起句「方中有人参」要看候选之后的原文（见 isFormulaReadingOpening）。
      shouldRedactNarrativeNameCandidate(candidate, whole.slice(offset + match.length, offset + match.length + 10))
        ? `${prefix}[已脱敏]` : match)
    // 病历抬头姓名改走**共享**判据（phi-sanitizer.scrubRecordHeaderName）。
    // 原先只有「句首 2-4 字 + 性别/年龄」一个上下文条件，靠一份「不该脱敏的词」黑名单兜底
    // （患者/病人/患儿/本例…，注释记着「线上 20 例语料有 12 例命中」）。黑名单挡不住临床措辞：
    //   「反复咳嗽，男，45岁」→「[已脱敏]，男，45岁」  主诉开头没了
    //   「初诊，女，32岁」「既往体健，男，60岁」同样被吃；「患者男，45岁」连「男」都被吃
    //   （「患者男」是 3 字，不等于黑名单里的「患者」）
    // 这是**送模型路径上的临床信息丢失**，不是显示问题。
    // 共享判据改用「姓氏枚举 ∩ 上下文」正向交集：认得出姓名（含复姓「欧阳明月」，
    // 单字姓枚举覆盖不到），又不误伤临床措辞。实测 6 条非姓名抬头全部保留。
    // 保留原脱敏标记 [已脱敏]，避免无谓改动既有签名载荷。
    .replace(/\b1[3-9]\d{9}\b/g, "[手机号已脱敏]")
    .replace(/\b0\d{2,3}-?\d{7,8}\b/g, "[电话已脱敏]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[邮箱已脱敏]")
    .replace(/\b[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b/g, "[证件号已脱敏]")
    .replace(/(身份证号?|证件号?|医保号|社保号|就诊号|门诊号|住院号|病案号|病历号|病例号|病例编号|电子病历号|医疗记录号|患者编号|MRN)\s*#?\s*[:：=]?\s*[A-Za-z0-9][A-Za-z0-9._/#-]{3,}/gi, (_match, label: string) => {
      return `${label}：[已脱敏]`;
    })
    .replace(/(?:住址|地址|家庭住址|工作单位)\s*[:：]?\s*[^，；。\n]+/g, (match) => {
      const label = match.split(/[:：]/)[0] || "地址";
      return `${label}：[已脱敏]`;
    })
    .replace(/(?:出生日期|出生年月|生日)\s*[:：]?\s*\d{4}[-/年]\d{1,2}(?:[-/月]\d{1,2}日?)?/g, (match) => {
      const label = match.split(/[:：]/)[0] || "出生日期";
      return `${label}：[已脱敏]`;
    }));
}

export function sanitizeFreeTextForExternalClinicalService(text: string, explicitNames: string[] = []): string {
  let next = text;
  for (const name of explicitNames) {
    const cleaned = name.trim();
    if (cleaned) next = next.replaceAll(cleaned, "[已脱敏]");
  }
  return scrubPhi(next)
    .replace(/<!--\s*DIAGNOSIS_JSON_(?:START|END)\s*-->/gi, "[用户输入结构标记已移除]")
    .replace(/<<<CDSS_STREAM_FINAL>>>/g, "[用户输入流标记已移除]");
}
