import clinicalRequiredFieldJson from "../data/clinical-required-field-matrix.json" with { type: "json" };

// 必填字段口径（clinical-required-field-matrix 生成物）的读取层。2026-12-13 从 clinical-governance-tables.ts
// 原样迁出：那份文件同时读证候、治法等大词表（约 2.3MB），浏览器端只需要这里的字段标签与开方期口径，
// 不应为一个标签函数把整套术语表打进页面。clinical-governance-tables 继续原样导出这三个函数。

export type RequiredFieldPolicyEntry = {
  id: string;
  label: string;
  casePaths: readonly string[];
  m02TargetField?: string;
  stagePolicy: Readonly<Record<string, string>>;
  currentEnforcement: string;
  unknownPolicy: string;
  rationale: string;
};

const requiredFieldEntries = clinicalRequiredFieldJson.entries as readonly RequiredFieldPolicyEntry[];
const requiredFieldById = new Map(requiredFieldEntries.map((entry) => [entry.id, entry]));

export function clinicalRequiredFieldPolicy(id: string): RequiredFieldPolicyEntry | undefined {
  return requiredFieldById.get(id);
}

export function clinicalRequiredFieldLabel(id: string, fallback: string): string {
  return requiredFieldById.get(id)?.label || fallback;
}

export function clinicalFieldRequiresExplicitPrescriptionState(id: string): boolean {
  const policy = requiredFieldById.get(id)?.stagePolicy.prescribe || "";
  return policy.includes("explicit_state_required") || policy.startsWith("required_for_");
}
