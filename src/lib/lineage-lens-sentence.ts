/**
 * 辨证依据里流派视角那一句（第十八轮起，选了流派时提示词要求末尾写一句）的认法，收成这一处（2026-10-29 第三十轮）。
 * 此前两处各认各的：依据重写（m03-rationale-coverage）只认「以下按常规辨证处理」与「从…看」，不认「扶阳学派看阴阳实据，本例…」
 * 这种以派名起头、流派适用时不带「以下按常规辨证处理」的写法，重写稿按「不写流派」把它丢了（甲方 10/29 实测：选了扶阳的风寒感冒，
 * 依据里没有扶阳那一句）；去掉别派眼目句（tcm-formula-provenance）只认派名起头。
 */
export const LINEAGE_LENS_SUBJECT: Readonly<Record<string, string>> = {
  "classical-formula": "经方", "warm-disease": "温病", "nourish-yin-danxi": "丹溪", "warm-tonify": "温补", "support-yang": "扶阳",
  "spleen-stomach": "脾胃学派",
};

/** 以派名起头的眼目句（「扶阳学派看…」「按温病思路重…」）的派名；不是这种写法时返回 undefined。 */
export function lineageLensSubject(sentence: string, subjects: readonly string[] = Object.values(LINEAGE_LENS_SUBJECT)): string | undefined {
  const match = new RegExp(`^(?:按|从)?(${subjects.join("|")})(?:学派|思路|派)?(?:看|重)`, "u").exec(String(sentence || "").trim());
  return match?.[1];
}

/** 流派视角那一句：派名起头的眼目句，或「从…看，…」「…，以下按常规辨证处理」。 */
export function isLineageLensSentence(sentence: string): boolean {
  const text = String(sentence || "").trim();
  return /以下按常规辨证处理|^从[^，,。]{1,16}看/u.test(text) || lineageLensSubject(text) !== undefined;
}

/**
 * 眼目句说的是「这一派认证要看哪几项，本例病历里没有」：「经方思路看六经归属与方证眼目，本例仅见流涕、咳嗽，未见恶寒发热、汗出、脉浮紧等
 * 六经表证眼目」。「未见…」那一小句不是在替病人否认症状，逐项改成「病历尚未确认X是否存在」「脉象待核实」就读不通了（第一一四轮：甲方多选
 * 经方，真实病历 451 份里约 170 份有这样一小句）。只护这一小句，同一句里的阳性所见、化验、别的否认照旧过净化——整句放行会把模型编的
 * 「本例见…脉浮紧、苔薄白」一起放过去（两份复核都指出）。与病历相反的「未见恶寒」由后面的 withoutDenialsOfRecordedFindings 删，不归这里管。
 * 「无」开头的多是对本例的否认，要以「等…眼目/见证/依据…」收尾才算；「无汗、恶寒…」里的无汗是体征，不算；小句里有转折（未见X而…）的后半句
 * 是另一层意思，也不护。
 */
const LENS_CLAUSE_LEAD = "^(?:[但然而且亦并尚惟唯又均仅]|本例)*";
const LENS_ABSENCE = new RegExp(`${LENS_CLAUSE_LEAD}(?:尚?未见|未有|不见|尚?缺(?:乏|少)?|未(?:记录|提及))`, "u");
const LENS_DENIAL = new RegExp(`${LENS_CLAUSE_LEAD}(?:没有|无(?![汗痰苔](?:[、，,；;。]|$)))(?=.*等[^，,。；;]{0,12}(?:眼目|见证|依据|表现|要点|证据|方证)$)`, "u");
function statesLensAbsence(clause: string): boolean {
  const lead = LENS_ABSENCE.exec(clause) || LENS_DENIAL.exec(clause);
  return lead !== null && !/[而但却反仅唯惟伴]/u.test(clause.slice(lead[0].length));
}

/** 对辨证依据整段做的否认改写（rewrite）不碰眼目句里「未见哪几项」的小句：先换成占位，改写完再放回。 */
export function withLensAbsencesKept(text: string, rewrite: (text: string) => string): string {
  const kept: string[] = [];
  const shielded = String(text || "").split(/(?<=。)/u).map((sentence) => lineageLensSubject(sentence) === undefined ? sentence
    : sentence.replace(/[^，,；;。]+/gu, (clause) => statesLensAbsence(clause.trim()) ? `__CDSS_LENS_${kept.push(clause) - 1}__` : clause)).join("");
  return rewrite(shielded).replace(/__CDSS_LENS_(\d+)__/gu, (_token, index: string) => kept[Number(index)] ?? "");
}
