import { z } from "zod";
import { TCM_TREATMENT_PROJECT_CODES } from "./tcm-treatment-display-index";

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
