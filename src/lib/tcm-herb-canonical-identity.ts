/**
 * 药名身份归一（处方编辑工作台与开方合同共用的唯一实现）。
 *
 * 2026-12-13 从 diagnosis-stage-contract.ts 原样迁出：浏览器端药味工作台只需要这一个归一函数，
 * 原先为它整份引入开方合同（连带方剂目录、教材证型表等约 46MB 知识表进了前端包）。
 * 代码逐字未改；diagnosis-stage-contract 照旧 re-export，服务端调用方不受影响。
 */
import tcmKnowledgeIdentitySource from "../data/tcm-knowledge.json";
import { resolveGovernedTcmHerbIdentity } from "./tcm-herb-identity";

type TcmKnowledgeIdentitySource = {
  herbs?: Array<{ name?: string; aliases?: string[] }>;
  commonHerbs?: Array<{ name?: string }>;
};

function normalizedTcmHerbIdentityToken(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\s（）()]/g, "")
    .replace(/(?:饮片|颗粒)$/g, "")
    .trim();
}

const tcmHerbCanonicalNameByToken = new Map<string, string>();
const tcmIdentitySource = tcmKnowledgeIdentitySource as TcmKnowledgeIdentitySource;
for (const item of tcmIdentitySource.herbs || []) {
  const name = String(item.name || "").trim();
  if (!name) continue;
  const baseName = name.replace(/[（(][^（）()]+[）)]/g, "").trim();
  const parentheticalAliases = Array.from(name.matchAll(/[（(]([^（）()]+)[）)]/g), (match) => match[1])
    .flatMap((value) => value.split(/[、，,；;\/]/).map((part) => part.trim()).filter(Boolean));
  for (const variant of [name, baseName, ...parentheticalAliases, ...(item.aliases || [])]) {
    const token = normalizedTcmHerbIdentityToken(variant);
    if (token && !tcmHerbCanonicalNameByToken.has(token)) tcmHerbCanonicalNameByToken.set(token, name);
  }
}
for (const item of tcmIdentitySource.commonHerbs || []) {
  const name = String(item.name || "").trim();
  const token = normalizedTcmHerbIdentityToken(name);
  if (token && !tcmHerbCanonicalNameByToken.has(token)) tcmHerbCanonicalNameByToken.set(token, name);
}

/** One prescription identity, with T9 as the only alias/preparation resolver. */
export function canonicalTcmHerbIdentity(value: unknown): string {
  const token = normalizedTcmHerbIdentityToken(value);
  if (!token) return "";
  const governedIdentity = resolveGovernedTcmHerbIdentity(token);
  if (governedIdentity.status === "ambiguous") return token;
  if (governedIdentity.canonicalName) {
    const canonicalToken = normalizedTcmHerbIdentityToken(governedIdentity.canonicalName);
    return tcmHerbCanonicalNameByToken.get(canonicalToken) || governedIdentity.canonicalName;
  }
  const direct = tcmHerbCanonicalNameByToken.get(token);
  if (direct) return direct;
  return token.toLowerCase();
}
