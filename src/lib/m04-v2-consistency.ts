/**
 * 开方 v2 的一致性扫描（重做阶段三，2026-12-13）。纯函数，只找不改。
 *
 * v2 不再在交付前替模型改方义与注意事项（设计：代码只在安全红线处删除或标注）。v2 第一轮成对盲评里模型原样交付后
 * 明显变差的几类，这里逐类检出，交给「按检查结果交还模型重写一次」（m04-v2-revision.server.ts）：
 *   analysis_absent_herb      方义讲了药味表里没有的药（去/易/不用 某药的写法与随证加减里的药不算）；
 *   analysis_role_mismatch    方义写「X为君/臣/佐/使」与药味表 X 的角色不一致；
 *   analysis_processing       方义提及药表里有炮制前缀的药时漏写了前缀；
 *   analysis_false_base_edit  方义开头说「去某药/加某药」，与所承接原方的组成不符（判据与 v1 的 withoutFalseBaseFormulaEdits 同源）；
 *   modification_against_precaution  注意事项说不宜滋补、忌温燥，加减却加补益药或温燥药（第八十轮余项：太子参与「不宜滋补」）。
 */
import {
  analysisProcessingPrefixes,
  foreignMentionExempt,
  formulaAnalysisHerbMentions,
  formulaAnalysisRoleAssignments,
  withoutFalseBaseFormulaEdits,
} from "./formula-analysis-review";
import { getTcmHerbFunctionCategories } from "./tcm-knowledge";
import precautionSource from "../data/tcm-modification-precautions.source.json" with { type: "json" };
import { canonicalTcmHerbIdentity } from "./tcm-herb-canonical-identity";

export type M04ConsistencyCode =
  | "analysis_absent_herb"
  | "analysis_role_mismatch"
  | "analysis_processing"
  | "analysis_false_base_edit"
  | "modification_against_precaution";

export type M04ConsistencyFinding = { code: M04ConsistencyCode; detail: string; modificationIndex?: number };

export type M04ConsistencyInput = {
  name?: string;
  herbs: ReadonlyArray<{ name: string; role?: string; processing?: string }>;
  formulaAnalysis?: string;
  modifications?: ReadonlyArray<{ herbName?: string; action?: string; actionType?: string; trigger?: string }>;
  precautions?: readonly string[];
  /** 所承接原方（方剂目录/原方表）的组成；没有时不判增减主张。 */
  baseIngredients?: readonly string[];
  baseVariantIngredients?: readonly string[];
};

const stripNote = (name: string) => String(name || "").replace(/[（(][^）)]*[）)]/gu, "").replace(/\s+/gu, "").trim();
const identityOf = (name: string) => canonicalTcmHerbIdentity(stripNote(name)) || stripNote(name);

/** 注意事项里「不宜滋补」「忌温燥」一类的总括禁忌（不点药名）。 */
const PRECAUTION_AGAINST = precautionSource.rules.map((rule) => ({
  ...rule, pattern: new RegExp(rule.pattern, "u"),
}));

function isAddition(row: { action?: string; actionType?: string }): boolean {
  const action = String(row.action ?? row.actionType ?? "").trim();
  return action === "加" || action === "add";
}

export function m04ConsistencyFindings(input: M04ConsistencyInput): M04ConsistencyFinding[] {
  const findings: M04ConsistencyFinding[] = [];
  const herbNames = input.herbs.map((herb) => stripNote(herb.name)).filter(Boolean);
  const own = new Set(herbNames.map(identityOf));
  const modificationHerbs = new Set((input.modifications || []).map((row) => identityOf(String(row.herbName || ""))).filter(Boolean));
  const analysis = typeof input.formulaAnalysis === "string" ? input.formulaAnalysis : "";
  if (analysis.trim()) {
    const mentions = formulaAnalysisHerbMentions(analysis);
    const prefixes = analysisProcessingPrefixes(input.herbs);
    const tableNames = new Set([...prefixes].map(([name, prefix]) => prefix + name));
    const missing = new Set<string>();
    for (const mention of mentions) {
      const prefix = prefixes.get(mention.token);
      if (prefix && !analysis.slice(0, mention.start).endsWith(prefix)
          && !foreignMentionExempt(analysis, mentions, mention)) missing.add(prefix + mention.token);
    }
    for (const name of missing) findings.push({ code: "analysis_processing", detail: `方义须按药表写全炮制名「${name}」` });
    const absent = [...new Set(mentions
      .filter((mention) => !tableNames.has(mention.token))
      .filter((mention) => !own.has(identityOf(mention.token)) && !herbNames.includes(mention.token))
      .filter((mention) => !modificationHerbs.has(identityOf(mention.token)))
      .filter((mention) => !foreignMentionExempt(analysis, mentions, mention))
      .map((mention) => mention.token))];
    for (const herb of absent) findings.push({ code: "analysis_absent_herb", detail: herb });
    const roles = formulaAnalysisRoleAssignments(analysis, herbNames);
    for (const herb of input.herbs) {
      const declared = roles.get(stripNote(herb.name));
      if (declared && herb.role && declared !== herb.role) {
        findings.push({ code: "analysis_role_mismatch", detail: `${stripNote(herb.name)}：方义写${declared}、药味表为${herb.role}` });
      }
    }
    if (input.baseIngredients?.length) {
      const edited = withoutFalseBaseFormulaEdits(analysis, input.baseIngredients, herbNames, input.baseVariantIngredients || []);
      if (edited.changed) findings.push({ code: "analysis_false_base_edit", detail: "方义所说的增减与所承接原方组成不符" });
    }
  }
  const precautions = (input.precautions || []).map((line) => String(line || ""));
  for (const rule of PRECAUTION_AGAINST) {
    const line = precautions.find((text) => rule.pattern.test(text));
    if (!line) continue;
    (input.modifications || []).forEach((row, index) => {
      if (!isAddition(row)) return;
      const herb = stripNote(String(row.herbName || ""));
      if (!herb) return;
      const categories = getTcmHerbFunctionCategories(identityOf(herb) || herb).join("；");
      if (rule.herbCategories.some((name) => categories.includes(name))) {
        findings.push({ code: "modification_against_precaution", detail: `加减加${herb}（${rule.label}），注意事项写「${line.slice(0, 30)}」`, modificationIndex: index });
      }
    });
  }
  return findings;
}
