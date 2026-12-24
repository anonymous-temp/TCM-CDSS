import constraints from "../data/rx-case-constraints.source.json";
import { recordedFindingReading, recordedMaxBodyTemperature } from "./diagnosis-safety";
import { assessPregnancyState, isPositiveOrPossibleClinicalState } from "./clinical-state";
import { labeledAgeYears } from "./pediatric-dose-rule";
import { TOPICAL_MEDICATION_FORM } from "./local-patent-medicine-candidates";
import { labelHasChildDosing } from "./medication-label-usage";

const TOPICAL_ROUTE = /外用|撒|涂|敷|贴|喷|滴|搽|擦|熏洗|坐浴|塞入|含漱/u;
const SELF_CARE_REFERRAL = /(?:上|去|到)医院就诊|及时就医/u;
const FUTURE_COURSE_CONDITION = /(?:服药|用药|使用|服用)[^。；;，,]{0,6}(?:\d+|[一二两三四五六七])\s*(?:天|日|周)|症状(?:无|未|没有)(?:缓解|改善|好转)|无效/u;

/** Only explicit label stop/contraindication instructions and affirmed current patient findings. */
export function medicineLabelConflictsWithCase(label: { name?: unknown; usage?: unknown; riskNote?: unknown; contraindication?: unknown; precaution?: unknown; indication?: unknown; functionIndication?: unknown }, caseText: string, ageYears?: number | null): boolean {
  if (!caseText) return false;
  // 已知未满 12 岁、说明书没有适用的儿童用量（只写成人量，或「小儿酌减」「儿童遵医嘱」）：不推荐，由规划改选带儿童用量的品种
  //（第六十五轮，甲方百例 D065 5 岁外感风寒颗粒、D067 6 岁、D074 8 岁，用量栏只能写「待医师核定」，评审判中成药推荐不合格）。
  // 年龄未登记的按成人（与饮片、说明书取量同一口径）；12–17 岁照旧给说明书用量或待核定，不在此排除。
  // 规划阶段的病历文本不带「患者年龄」标签行，由调用方传入年龄；编译与交付读接地文本里的标签行。
  const age = ageYears ?? labeledAgeYears(caseText.normalize("NFKC"));
  const usageText = typeof label.usage === "string" ? label.usage.trim() : "";
  // 外用品按患处取量（「撒放在溃疡面上」「涂患处」），与年龄无关，不在此列（fresh f30：3 岁口疮的外用散剂）。
  // 写了儿童分档但解析不出数量的（中文数字分档）照推，用量栏仍写待核定。
  if (age !== undefined && age < 12 && usageText && !labelHasChildDosing(usageText, String(label.name || "")) && !TOPICAL_ROUTE.test(usageText)) return true;
  const current = caseText.split("\n").filter((line) => !constraints.nonCurrentFindingFields.includes(line.match(/^\s*([^:：]+)[:：]/u)?.[1].trim() || "")).join("\n");
  const warning = [label.riskNote, label.contraindication, label.precaution].filter((value) => typeof value === "string").join("；");
  // 病历记录在孕或可疑妊娠：说明书写孕妇禁用、忌用、慎用的中成药不推荐（第五十一轮，甲方 100 例 C097 孕 12 周推荐了说明书孕妇慎用的成药且未提示；
  // 与饮片「已记录妊娠不用药典孕妇慎用药」同一口径）。
  // 「孕妇及哺乳期妇女禁用」「孕妇、产妇及哺乳期妇女慎用」中间隔着并列的人群，同一短句内放宽到 12 个字（第一一五轮：本机说明书里中成药 335 条、
  // 西药约 400 条是这种写法，布洛芬缓释胶囊就是，此前都认不出）。
  if (/(?:孕妇|妊娠期妇女|妊娠期|怀孕)(?:[^。；;\n]{0,4}|[^，,。；;\n]{0,12})(?:禁用|忌用|慎用|忌服|慎服)/u.test(warning) && isPositiveOrPossibleClinicalState(assessPregnancyState(caseText))) return true;
  for (const clause of warning.split(/[。；;\n]/u)) {
    if (!/停[药用服]|禁用/u.test(clause)) continue;
    // Conditional adverse-event lists are bound to the stop instruction, not unrelated neighboring warnings.
    if (!constraints.stopConditionCues.some((cue) => clause.includes(cue))) continue;
    for (const group of constraints.stopSymptoms) if (group.some((term) => clause.includes(term)) && group.some((term) => recordedFindingReading(current, term) === "affirmed")) return true;
  }
  // 非处方药说明书写给自我药疗者的就诊边界（「发热体温超过38.5℃的患者应去医院就诊」「扁桃体有化脓…应去医院就诊」）：
  // 本例当前已经达到的，病情已超出该品的适用范围，不推荐（第六十五轮，甲方百例 D074：8 岁乳蛾实测 38.6℃、扁桃体脓点，
  // 推荐了说明书写「高热体温超过38.5℃及扁桃体肿大者请及时上医院就诊」的喉咽清口服液）。「服药N天症状无缓解应就诊」是服药以后的条件，不算。
  const measured = recordedMaxBodyTemperature(caseText);
  for (const clause of warning.split(/[。；;\n]/u)) {
    if (!SELF_CARE_REFERRAL.test(clause) || FUTURE_COURSE_CONDITION.test(clause)) continue;
    const threshold = clause.match(/体温(?:超过|高于|大于|>|＞|≥)\s*(\d{2}(?:\.\d)?)\s*(?:℃|°C|度)/u);
    if (threshold && measured !== undefined && measured > Number(threshold[1])) return true;
    for (const group of constraints.selfCareReferralFindings) {
      if (group.some((term) => clause.includes(term)) && group.some((term) => recordedFindingReading(current, term) === "affirmed")) return true;
    }
  }
  // 外用药说明书写皮肤破溃、破损、糜烂处禁用或不宜用，病历当前有破溃、糜烂、渗液的：不推荐（团队 2026-12-01 审核 D078 丹皮酚软膏；
  // 写法与病历用语见 rx-case-constraints.source.json brokenSkinNote）。
  if (TOPICAL_ROUTE.test(usageText) && new RegExp(constraints.brokenSkinLabelProhibition, "u").test(warning) &&
    constraints.brokenSkinRecordTerms.some((term) => recordedFindingReading(current, term) === "affirmed")) return true;
  const indication = String(label.indication || label.functionIndication || "");
  // Exclusive labelled ulcer indications cannot be supported by an explicitly ulcer-negative record.
  if (constraints.ulcerIndicationTerms.some((term) => indication.includes(term)) && !constraints.broaderGastricIndications.some((term) => indication.includes(term)) && recordedFindingReading(current, "溃疡") === "denied") return true;
  return false;
}

/**
 * 不作为门诊候选的药（确定性收口，与提示同一规则）：注射剂与生物制剂；病历里已经写着患者正在使用的药。
 * 「已在用」按药名主干（去掉盐类前缀与剂型）是否出现在病历的既往史、用药史、现病史里判断；主干不足 3 个字的不判，免得误删。
 * inUse（第一一六轮，说明书喂核对规则的一档才给）：在用药与候选药按说明书成份含同一种化学药的也不推荐——在服感冒灵（含对乙酰氨基酚）
 * 再推荐对乙酰氨基酚片。外用与内服不互比。饮片成份的重复另由 patentMedicineDuplication 判。
 */
export type InUseMedicineIngredients = { candidate: readonly string[]; inUse: readonly { name: string; chemicals?: readonly string[] }[] };
export function medicineCandidateExcludedForCase(name: string, caseText: string, ingredients?: InUseMedicineIngredients): "injection" | "already_in_use" | "same_ingredient_in_use" | undefined {
  const cleaned = name.normalize("NFKC").replace(/\s+/g, "");
  if (/注射|针剂|单抗|输液/.test(cleaned)) return "injection";
  const core = cleaned.replace(/(?:缓释|控释|肠溶)?(?:片|胶囊|颗粒|丸|口服液|注射液|喷雾剂|滴丸|糖浆|散|膏)$/g, "").replace(/^(?:盐酸|硫酸|磷酸|枸橼酸|马来酸|苯磺酸|酒石酸|富马酸|琥珀酸|醋酸)/, "");
  if (core.length >= 3 && caseText.normalize("NFKC").replace(/\s+/g, "").includes(core)) return "already_in_use";
  const topical = (value: string) => TOPICAL_MEDICATION_FORM.test(value);
  if (ingredients?.inUse.some((item) => topical(item.name) === topical(name) && item.chemicals?.some((chemical) => ingredients.candidate.includes(chemical)))) return "same_ingredient_in_use";
  return undefined;
}
