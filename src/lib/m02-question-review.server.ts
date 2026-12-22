import {
  enforceM02UnansweredAxes,
  ensureQuestionStructuredEnvelope,
  m02ProceedWhenSettled,
  m02QuestionRationaleNeedsNeutralization,
  mapM02PlanQuestions,
  neutralizeM02PlanQuestionRationales,
  parseM02PlanFromContent,
  removeM02PlanQuestions,
} from "./m02-question-contract";
import { isGovernedTcmDiseaseName } from "./clinical-terminology";
import { rewriteAllowed } from "./pipeline-policy";
import { identifyKnownFormulaNames } from "./tcm-formula-provenance";

type M02PlanQuestion = NonNullable<ReturnType<typeof parseM02PlanFromContent>>["questions"][number];

function startsAsIndependentPositive(value: string): boolean {
  const normalized = value.normalize("NFKC").trim();
  return /^(?:患者|目前|当前|本次)?\s*(?:存在|出现|发生|伴有|伴|有)(?!无)/.test(normalized) ||
    /^(?:患者|目前|当前|本次)?\s*(?:已经|已|正在|处于)?\s*(?:妊娠|怀孕|备孕)(?!.*(?:未|无|否认))/.test(normalized);
}

function compactOption(value: string): string {
  return value.normalize("NFKC").replace(/[\s，。；、：:,.!?！？()（）\[\]【】_*_-]+/g, "");
}

function explicitlyNegativeOption(value: string): boolean {
  return /(?:没有|否认|未见|不伴|不存在|未出现|未发生|从未|无)(?!法|需)/.test(value.normalize("NFKC"));
}

function binaryPresenceOptionsNotExclusive(question: string, answers: string[]): boolean {
  if (answers.length !== 2 || !/(?:是否|有无|有没有|可有|伴不伴)/.test(question)) return false;
  const negativeCount = answers.filter(explicitlyNegativeOption).length;
  // A presence/absence question needs one affirmative and one negative branch. Two differently
  // worded positive manifestations (or two negative variants) are multi-select choices disguised
  // as a radio button and must not reach the clinician.
  return negativeCount !== 1;
}

function optionAnswersOverlap(answers: string[]): boolean {
  if (answers.length !== 2) return false;
  const [left, right] = answers.map(compactOption);
  return Boolean(left && right) && (left === right || (left.length >= 3 && right.includes(left)) || (right.length >= 3 && left.includes(right)));
}

function isUnrelatedReproductiveStatusQuestion(question: string, clinicalSource: string): boolean {
  if (!/(?:妊娠|怀孕|备孕|哺乳)/.test(question)) return false;
  // Reproductive status remains clinically important at the medication boundary, but it must not
  // displace one of the single M02 round's chief-complaint questions unless the encounter itself is
  // reproductive/obstetric. Unknown status is preserved for the later doctor-confirmation boundary.
  return !/(?:月经|经期|经量|痛经|闭经|停经|备孕|妊娠|怀孕|孕期|产后|哺乳|带下|阴道|胎动|妇科|不孕)/.test(clinicalSource);
}

function deterministicallyRemovable(question: M02PlanQuestion, clinicalSource: string): boolean {
  const clinicalOptions = question.options.filter((option) => option.kind === "clinical_fact");
  if (isUnrelatedReproductiveStatusQuestion(question.question, clinicalSource)) {
    return true;
  }
  // Two independent positive findings are not a single-choice branch: both can be true at once.
  // Categorical alternatives (cold/hot, watery/formed, etc.) are kept.
  if (clinicalOptions.length === 2 && clinicalOptions.every((option) => startsAsIndependentPositive(option.answer))) {
    return true;
  }
  const clinicalAnswers = clinicalOptions.map((option) => option.answer);
  if (binaryPresenceOptionsNotExclusive(question.question, clinicalAnswers) || optionAnswersOverlap(clinicalAnswers)) {
    return true;
  }
  // "Dry cough" is already the answer to a sputum-presence question. Asking for sputum colour or
  // texture again cannot add information unless the record later documents sputum production.
  return /(?:干咳|无痰)/.test(clinicalSource) && /(?:有没有|是否|有无).{0,16}痰|咳嗽.{0,12}痰/.test(question.question);
}

function redundantAcuteAbdomenQuestionIds(questions: readonly M02PlanQuestion[]): string[] {
  const triage = questions.find((question) => {
    const acuteMarkers = question.question.match(/突然|剧烈|加重|反跳痛|僵硬|持续呕吐|停止排气排便/g) || [];
    return /腹痛|肚子.{0,6}痛/.test(question.question) && acuteMarkers.length >= 2;
  });
  if (!triage) return [];
  return questions.flatMap((question) =>
    question.id !== triage.id &&
    /腹痛|肚子.{0,6}痛|绞痛|持续性疼痛/.test(`${question.question}；${question.reason}；${question.expectedDecisionImpact}`)
      ? [question.id]
      : []);
}

/** 「痰饮」「水饮」这类病名、病机也以「饮」收尾，「温中方」说的是一类方，都不是方名。 */
const formulaNamesIn = (text: string) => identifyKnownFormulaNames(text)
  .filter((name) => /(?:[汤散丸饮丹煎膏珠]|饮子|要方)$/u.test(name) && !isGovernedTcmDiseaseName(name) && !/^[痰水留悬溢支]饮$/u.test(name));

const USED_FORMULA = "[\\u4e00-\\u9fff]{2,10}?(?:[汤散丸丹煎]|(?<![之痰水留悬溢支冷热温凉])饮)(?:加减)?(?:类方|类)?";
/** 「，用三拗汤合止嗽散」「用白虎加桂枝汤」：只认「用」字后面、到标点为止的方名，目录里没有的写法（知柏地黄汤）也认；「忌用生冷寒凉之饮」不是方名。 */
const USED_FORMULA_PHRASE = new RegExp(`[，,、]?\\s*(?<![忌禁勿慎不服外喜使应])(?:宜|可|多|常|则)?(?:选用|用(?![于来以])|选(?!择))\\s*${USED_FORMULA}(?:\\s*(?:合|或|及|、)\\s*${USED_FORMULA})*(?=[，,；;。]|$)`, "gu");
/** 去掉方名以后「指向」「是否选用」没了下文：说的就是哪首方，没有别的意思可留。 */
const NOTHING_LEFT = /(?:指向|支持|提示|属于|偏向|多为|是否|选用|[用选以为或及与和])\s*(?=[，,；;。]|$)|(?:^|[，,；;。])\s*(?:若|如|则|宜|可)\s*(?=[，,；;。]|$)/u;

/**
 * 追问卡上不出现方名（辨证还没做、处方更没核对过），但只去掉方名，「两种回答各指向什么」照留
 *（第一一四轮第三批：真实流量 407 张追问卡里 71 张因为顺带写了「用三拗汤」整句换成「有助于缩小证候范围」的套话）。
 * 去掉以后读不通的原样返回，由下面整句换掉。
 */
export function rationaleWithoutFormulaNames(text: string): string {
  // 以「饮」收尾的要是目录里的方名才算（桑菊饮）；「喜用热水冲饮」说的是喝水。
  let out = text.replace(USED_FORMULA_PHRASE, (phrase) => phrase.includes("饮") && identifyKnownFormulaNames(phrase).length === 0 ? phrase : "");
  for (const name of formulaNamesIn(out).sort((a, b) => b.length - a.length)) {
    // 「是否曾服用六味地黄丸」「外用过如意金黄散」问的是用药史，去掉方名就没了意思。
    if (new RegExp(`(?:服|用|吃|敷|贴)过?${name}`, "u").test(out)) return text;
    for (const suffix of ["类方", "类", ""]) {
      // 方名后面还接着字（桂枝汤证、小柴胡汤和解少阳）时去掉方名就读不通：整句交给下面换成中性写法。
      out = out.replace(new RegExp(suffix ? `${name}${suffix}(?!证|适应)` : `${name}(?=[，,；;。、：:）)]|方向|[合或及与](?![\\u4e00-\\u9fff]{0,2}[证法解])|$)`, "gu"), "");
    }
  }
  if (out === text) return text;
  if (formulaNamesIn(out).length > 0) return text;
  out = out.replace(/[，,、]+(?=[；;。，,]|$)/gu, "").trim();
  return NOTHING_LEFT.test(out) ? text : out;
}

const DETERMINISTIC_REMOVAL_RATIONALE = "确定性复核已移除病历已回答或不满足单选互斥要求的候选问题。";

/**
 * M02 出题的确定性收口：删掉病历已答过、A/B 不互斥、无关妊娠占位、急腹症重复的问题，
 * 把诱导性/空泛/时间范围矛盾的追问理由换成服务端中性模板；计划被删空时给一条服务端自有的
 * 主诉类别兜底题，保证医生仍有同一次 M02 机会。
 *
 * 2026-09-25 起这是唯一的收口，不再调模型复核。此前复核模型与出题同为 deepseek-flash
 * （同模型自评——与 2026-09-16 删掉的 M03/M04 复核同一形态）；实验 E1（34 例、同一份出题原文
 * 两臂对比）：模型复核臂删题 13、改理由 37，纯确定性臂删题 14、改理由 39，分歧双向、无一方系统性
 * 更好，而复核在 4.5s 的 M02 上多花 p50 1.16s。本函数即当时「复核不可用」分支，逐字保留。
 */
export function reviewM02QuestionPlan(
  content: string,
  clinicalSource: string,
  fallbackContent = "",
  /** 路由另行判定要删的题（m02-question-redundancy：病历已写明的模型题），与确定性删题走同一条收口。 */
  additionalRemovalIds: readonly string[] = [],
): string {
  const initialPlan = parseM02PlanFromContent(content);
  if (!initialPlan || initialPlan.decision !== "ask" || initialPlan.questions.length === 0) return content;
  const removalIds = [
    ...initialPlan.questions
      .filter((question) => deterministicallyRemovable(question, clinicalSource))
      .map((question) => question.id),
    ...redundantAcuteAbdomenQuestionIds(initialPlan.questions),
    ...additionalRemovalIds,
  ];
  const guardedContent = removalIds.length > 0
    ? removeM02PlanQuestions(content, removalIds, DETERMINISTIC_REMOVAL_RATIONALE)
    : content;
  const plan = parseM02PlanFromContent(guardedContent);
  if (!plan || plan.decision !== "ask" || plan.questions.length === 0) {
    // 计划被删空：路由总会提供一条服务端自有的主诉类别兜底题，保留同一次 M02 机会，
    // 而不是把「候选题都不合格」悄悄变成「无需追问」。兜底题同样过已答轴守卫。
    return plan?.decision === "proceed" && fallbackContent.trim() && !m02ProceedWhenSettled(clinicalSource)
      ? enforceM02UnansweredAxes(
          ensureQuestionStructuredEnvelope(fallbackContent, clinicalSource),
          clinicalSource,
        )
      : guardedContent;
  }
  // 辨证还没做、处方更没核对过，追问卡上不出现方名（「有汗多指向桂枝汤」）；只说证型、治法倾向的留模型原文（第一一四轮）。
  const keepDirections = !rewriteAllowed("m2.directionalRationale");
  const unnamedContent = keepDirections ? mapM02PlanQuestions(guardedContent, (question) => {
    const reason = rationaleWithoutFormulaNames(question.reason);
    return reason === question.reason ? question : { ...question, reason };
  }) : guardedContent;
  const leadingIds = (parseM02PlanFromContent(unnamedContent) || plan).questions
    .filter((question) => m02QuestionRationaleNeedsNeutralization(question, keepDirections) ||
      (keepDirections && formulaNamesIn(`${question.reason}\n${question.expectedDecisionImpact}`).length > 0))
    .map((question) => question.id);
  return leadingIds.length > 0
    ? neutralizeM02PlanQuestionRationales(unnamedContent, leadingIds)
    : unnamedContent;
}
