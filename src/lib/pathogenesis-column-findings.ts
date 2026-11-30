import { natureItemDeficiencyOrExcess } from "./nature-column-classification";
import columnTerms from "../data/pathogenesis-column-findings.source.json" with { type: "json" };

/**
 * 病位、病性、病机链之间代码查得出的前后不一致（第七十轮，结果审查：病机分析 70 条失败里本虚/标实栏与病机链或证名矛盾 16 条、
 * 病位栏漏了病机链说到的脏腑 12 条；证据与节点是否对应字面查不准，不在此列——舌脉证据本来就与表现不同字）。这里只查、不改：查出的几条交给定稿通读（final-consistency-review）
 * 逐条核对，确属矛盾的由它按病历改，改后照常过合同与投影；不属矛盾的它不改。第六十六轮试过由服务端重建病机栏，盲评更差（30 比 1），
 * 所以不由代码改栏目。纯函数，供测试。
 */
const ORGANS: readonly string[] = columnTerms.organs;
const DEFICIENCY_WORD = new RegExp(columnTerms.deficiencyPattern, "u");
const EXCESS_WORD = new RegExp(columnTerms.excessPattern, "u");

type Json = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : "");
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const object = (value: unknown): Json | undefined => (value && typeof value === "object" && !Array.isArray(value) ? value as Json : undefined);

export function pathogenesisColumnFindings(reasoning: Json): string[] {
  const overview = object(reasoning.overview) || {};
  const pathogenesis = object(reasoning.pathogenesis) || {};
  const nature = object(pathogenesis.natureDifferentiation) || {};
  const location = object(pathogenesis.locationDifferentiation) || {};
  const names = [text(overview.primarySyndrome), ...list(overview.secondarySyndromes).map(text)].filter(Boolean).join("、");
  const chain = list(pathogenesis.chain).map(object).filter((node): node is Json => Boolean(node));
  const chainText = chain.map((node) => text(node.pathogenesis)).join("；");
  const roots = list(nature.rootDeficiency).map(text).filter((item) => item && item !== "无");
  const branches = list(nature.branchExcess).map(text).filter((item) => item && item !== "无");
  const findings: string[] = [];
  // 证名或病机链说虚（不计「虚热」「虚火」这类本身属本虚的病性），本虚栏却空着。
  const deficiencyClaim = [names, chainText].join("；").match(DEFICIENCY_WORD)?.[0];
  if (roots.length === 0 && deficiencyClaim) findings.push(`本虚栏为空，而证名或病机链写了「${deficiencyClaim}」`);
  // 证名或病机链说邪实，标实栏却空着；栏里已有的条目自己都归本虚时才算空。
  const excessClaim = [names, chainText].join("；").match(EXCESS_WORD)?.[0];
  if (branches.filter((item) => natureItemDeficiencyOrExcess(item) !== "root").length === 0 && excessClaim &&
    !roots.some((item) => item.includes(excessClaim))) findings.push(`标实栏为空，而证名或病机链写了「${excessClaim}」`);
  // 病机链说到的脏腑，病位栏没有。
  const locations = list(location.items).map(text).join("、");
  const missingOrgans = ORGANS.filter((organ) => chainText.includes(organ) && !locations.includes(organ));
  if (missingOrgans.length) findings.push(`病机链写到${missingOrgans.join("、")}，病位栏没有`);
  return findings.slice(0, 5);
}
