import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { TCM_TREATMENT_PROJECT_CODES } from "./tcm-treatment-display-index";
import { pipelineMode } from "./pipeline-mode";

export const M04_NON_PHARMA_FIELDS = ["diet", "lifestyle", "exercise", "emotion", "tcmTreatments", "precautions"] as const;

export const M04NonPharmaProposalSchema = z.object({
  diet: z.string().min(1).max(1600),
  lifestyle: z.string().min(1).max(1600),
  emotion: z.string().min(1).max(1600),
  // 运动保健（2026-09-28 甲方：公卫规范五类保健指导，运动单列）。可选：缺席不驳回整份处方。
  exercise: z.string().max(1600).nullable().optional(),
  acupointCare: z.string().max(1600).nullable(),
  tcmTreatments: z.array(z.object({
    projectCode: z.enum(TCM_TREATMENT_PROJECT_CODES),
    targetRef: z.string().regex(/^P\d{1,2}$/),
  })).max(3).default([]),
  // 注意事项：无 min(1)、无 refine。归一化（normalizeSubmittedPrecautions）已经在 safeParse
  // 之前把非法行丢掉并截断到 6 条，所以这里的类型/长度错误实际不可达——即字段级驳回面为零。
  // 原先的 monitoring 是 .min(1) + 两条 refine，是「随访监测能单独打掉整份处方」的隐蔽入口
  // （zod 路径码 too_small_nonPharma_monitoring 同样没有修复引导语）。
  precautions: z.array(z.string().min(2).max(200)).max(6).default([]),
});

type Envelope = Record<string, unknown>;

function record(value: unknown): value is Envelope {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// 模型不写 acupointCare。合并两个对象必须有一份完整原稿，不能靠补默认数组、
// 删掉未知键或无效项目得到合规值。对象键顺序不影响相等，数组顺序与每个字符串都必须相同。
const careFromModel = M04NonPharmaProposalSchema.omit({ acupointCare: true });

function resolveNonPharma(root: Envelope, candidate: Envelope, repairs: string[]): boolean {
  if (M04_NON_PHARMA_FIELDS.some((key) => Object.hasOwn(root, key) || Object.hasOwn(candidate, key))) return false;
  const primary = root.nonPharma;
  const shadow = candidate.nonPharma;
  if (!record(primary) || !record(shadow)) return false;
  const lift = isDeepStrictEqual(primary, {});
  const selected = lift ? shadow : primary;
  const parsed = careFromModel.safeParse(selected);
  if (!parsed.success || !isDeepStrictEqual(parsed.data, selected)) return false;
  if (lift) {
    root.nonPharma = selected;
    repairs.push("lifted_m04_nonempty_object:nonPharma");
  } else if (isDeepStrictEqual(shadow, {})) {
    repairs.push("removed_m04_empty_shadow:nonPharma");
  } else if (isDeepStrictEqual(primary, shadow)) {
    repairs.push("removed_m04_identical_shadow:nonPharma");
  } else {
    return false;
  }
  delete candidate.nonPharma;
  return true;
}

/**
 * Some proposals fill the misplaced array, then emit an empty array at the required path.
 * Resolve both copies before unknown-key stripping or compiler defaults. Never concatenate,
 * choose between two populated copies, or treat a value of the wrong type as empty.
 */
export function resolveM04ArrayPlacement(
  input: Envelope,
  rawCandidate: unknown = input.candidate,
): { value: Envelope; repairs: string[]; conflict?: string } {
  const original = { value: input, repairs: [] as string[] };
  if (pipelineMode() !== "v2") return original;
  const root = { ...input };
  const repairs: string[] = [];
  const candidate = record(rawCandidate) && rawCandidate !== input ? { ...rawCandidate } : undefined;
  function resolve(target: Envelope, shadow: Envelope, key: string) {
    if (!Object.hasOwn(target, key) || !Object.hasOwn(shadow, key)) return true;
    const rows = target[key];
    const extra = shadow[key];
    if (!Array.isArray(rows) || !Array.isArray(extra) || (rows.length && extra.length)) return false;
    if (extra.length) {
      target[key] = extra;
      repairs.push(`lifted_m04_nonempty_array:${key}`);
    } else {
      repairs.push(`removed_m04_empty_shadow:${key}`);
    }
    delete shadow[key];
    return true;
  }
  if (candidate) {
    if (Object.hasOwn(root, "nonPharma") && Object.hasOwn(candidate, "nonPharma")) {
      if (!resolveNonPharma(root, candidate, repairs)) return { ...original, conflict: "/candidate/nonPharma" };
    }
    for (const key of ["modifications", "patentAndWestern"]) {
      if (!resolve(root, candidate, key)) return { ...original, conflict: `/candidate/${key}` };
    }
    root.candidate = candidate;
  }
  const owner = candidate && Object.hasOwn(candidate, "nonPharma") ? candidate : root;
  if (record(owner.nonPharma) && Object.hasOwn(root, "tcmTreatments")) {
    const group = { ...owner.nonPharma };
    if (!resolve(group, root, "tcmTreatments")) return { ...original, conflict: "/tcmTreatments" };
    owner.nonPharma = group;
  }
  return repairs.length ? { value: root, repairs } : original;
}
