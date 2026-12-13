/**
 * 医生页面「总治法 / 治法说明」以服务端实际交付的辨病辨证正文为准（2026-12-13 前端包拆分）。
 *
 * 这两行由服务端 treatment-method-display.treatmentMethodDisplay 按签名结果的治法与教材表算出，
 * 写进辨病辨证正文「## 治则治法」一节（diagnosis-visible-summary.visibleDiagnoseFromReasoning）。
 * 页面此前在浏览器里用同一函数再算一遍，为此把教材证型表、原方组成表等约 5MB 知识表带进了前端包。
 * 现在页面读服务端写好的那两行；服务端照旧用同一函数，Markdown、HIS 与报告不变。
 *
 * 读法：
 *  - 只读正文本身的「## 治则治法」一节。有限结果兜底页没有这一节；附在有限页里的未签名工作草稿
 *   （m03-provisional-draft，二级标题降为三级）里也有同名两行，不读——它们说的不是签名结果。
 *  - 读到的「总治法」必须是本例签名治法可能的呈现（照原文，或把六字治法拆成四字项）；对不上时说明正文
 *    与本页展示的结果不是同一次交付，按签名治法原文呈现、不带教材出处。
 *  - 正文这一节没有「总治法」行，是服务端判它不可展示（labeledLine）；页面同样不展示。
 *  - 没有这一节时（有限结果页、旧快照）按签名治法原文呈现：有限结果页服务端本就不出教材出处，
 *    与拆分前页面的结果相同，scripts/test-rebuild-signed-display.mjs 钉着。
 *
 * 与拆分前页面不同的只有一类，方向是与服务端正文一致：服务端渲染正文时病名只归一过一次，签名前又被归一改写
 *（「胆石症→胆胀→胆胀病」），旧页面拿签名病名重算查不到教材行、不出出处，服务端正文出；现在页面与正文相同。
 *
 * 本文件不得引入知识表或服务端模块（scripts/test-rebuild-bundle.mjs 守着）。
 */
import { clinicalOutputLabel } from "./clinical-output-authority";
import { markdownCell } from "./diagnosis-display-shared";

export type TreatmentMethodDisplay = { text: string; reference: string };

type SignedTherapy = {
  therapy?: { overallMethod?: string | null } | null;
  overview?: { overallTherapy?: string | null } | null;
};

const METHOD_LABEL = "总治法";
const REFERENCE_LABEL = "治法说明";

/** 与 treatment-method-display 同一切分。 */
const termsOf = (value: string) => value.split(/[，,、；;。]/u).map(term => term.trim()).filter(Boolean);
const fourCharacters = (term: string) => /^\p{Script=Han}{4}$/u.test(term);
const sixCharacters = (term: string) => /^\p{Script=Han}{6}$/u.test(term);

/** 六字治法按两字一概念切成三段后可能取的四字项（与 treatmentMethodDisplay 的候选同序同集）。 */
function fourCharacterParts(term: string): string[] {
  if (!sixCharacters(term)) return [];
  const units = [term.slice(0, 2), term.slice(2, 4), term.slice(4)];
  return [units[0] + units[1], units[1] + units[2], units[0] + units[2]];
}

/**
 * 服务端写进辨病辨证正文的治法两行。没有「## 治则治法」一节时返回 undefined；
 * 有这一节而缺某一行时，该字段为 undefined（服务端判它不可展示）。
 */
export function renderedTherapyLines(deliveredDiagnosis: string | null | undefined): { text?: string; reference?: string } | undefined {
  if (typeof deliveredDiagnosis !== "string" || !deliveredDiagnosis) return undefined;
  const heading = `## ${clinicalOutputLabel("M03-therapy", "治则治法")}`;
  const lines = deliveredDiagnosis.split(/\r?\n/u);
  const start = lines.findIndex(line => line.trimEnd() === heading);
  if (start < 0) return undefined;
  const found: { text?: string; reference?: string } = {};
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2}\s/u.test(line)) break;
    const match = /^\*\*([^*]+)\*\*：(.*)$/u.exec(line);
    if (!match) continue;
    if (match[1] === METHOD_LABEL && found.text === undefined) found.text = match[2].trim();
    if (match[1] === REFERENCE_LABEL && found.reference === undefined) found.reference = match[2].trim();
  }
  return found;
}

/**
 * 正文里的「总治法」是否是这份签名治法的一种呈现：逐项照原文，或其中的六字项取了一个四字项
 *（treatmentMethodDisplay 只会这样改写），每一项原文都有着落。
 */
export function renderedMethodMatchesSigned(rendered: string, signedTerms: readonly string[]): boolean {
  const items = termsOf(rendered);
  if (!items.length || !signedTerms.length) return false;
  if (items.length === signedTerms.length && items.every((item, index) => item === signedTerms[index])) return true;
  const derivedFrom = (item: string, term: string) => item === term || (fourCharacters(item) && fourCharacterParts(term).includes(item));
  return items.every(item => fourCharacters(item) && signedTerms.some(term => derivedFrom(item, term))) &&
    signedTerms.every(term => items.some(item => derivedFrom(item, term)));
}

/** 页面展示用：以服务端交付的正文为准，见文件头。 */
export function deliveredTreatmentMethodDisplay(deliveredDiagnosis: string | null | undefined, reasoning: SignedTherapy): TreatmentMethodDisplay {
  // 页面此前传给 treatmentMethodDisplay 的就是这一串；没有可切分的治法时两行都不出。
  const signed = termsOf(reasoning.therapy?.overallMethod || reasoning.overview?.overallTherapy || "");
  if (!signed.length) return { text: "", reference: "" };
  const rendered = renderedTherapyLines(deliveredDiagnosis);
  if (rendered) {
    // 服务端渲染前对字段做了 markdownCell（竖线、换行改空格），比对用同一份。
    const serverTerms = termsOf(markdownCell(reasoning.therapy?.overallMethod) || markdownCell(reasoning.overview?.overallTherapy));
    if (rendered.text === undefined || renderedMethodMatchesSigned(rendered.text, serverTerms)) {
      return { text: rendered.text ?? "", reference: rendered.reference ?? "" };
    }
  }
  return { text: signed.join("，"), reference: "" };
}
