/** 仅供候选生成及说明书匹配，均为完整的系统占位句。 */
export const LABEL_MATCHED = "说明书用法字段已与本候选的说明书条目及指纹绑定。";
export const LABEL_MATCHED_FOR_DISCUSSION = "说明书用法字段已与本候选的说明书条目及指纹绑定；本候选仍为医生讨论项。";

export function isLabelMatchPlaceholder(value: unknown): boolean {
  return value === LABEL_MATCHED || value === LABEL_MATCHED_FOR_DISCUSSION;
}
