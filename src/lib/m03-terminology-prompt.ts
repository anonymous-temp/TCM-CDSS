import type { ControlledSemanticTarget } from "./controlled-semantic-normalization";

function candidateRows(target: ControlledSemanticTarget) {
  const { key, namespace, input, candidates } = target;
  return {
    key, namespace, input,
    candidates: candidates.map(({ id, canonical, aliases, metadata }) =>
      ({ id, canonical, aliases: aliases.slice(0, 8), ...(metadata ? { metadata } : {}) })),
  };
}

// 返回的 ID 仍由 validatedClosedSetDecision 对本组逐项核对。
export function semanticPrompt(targets: readonly ControlledSemanticTarget[]): string {
  return [
    "你是受控临床术语闭集映射器，不负责诊断，不得生成候选集外的术语。",
    "逐项判断 input 是否与候选中的某一项语义等价；只有同义/规范名差异时才能选择，相关但不等价必须弃权。",
    "candidateId 只能复制对应 candidates 中的 id；无法确定时必须为 null。confidence 为 0 到 1。",
    "只输出一个 JSON：{\"decisions\":[{\"key\":\"m1\",\"candidateId\":\"候选ID或null\",\"confidence\":0.0}]}，不要解释。",
    JSON.stringify(targets.map(candidateRows)),
  ].join("\n");
}
