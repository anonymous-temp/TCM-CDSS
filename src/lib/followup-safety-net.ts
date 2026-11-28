const FOLLOWUP_ACTION = /(?:复诊|就诊|急诊|转诊|现场评估|联系(?:医生|医疗机构)|拨打急救电话|复评|复查)/;
const FOLLOWUP_TRIGGER = /(?:若|如|一旦|当|出现|发生|持续|加重|恶化|不缓解|无改善|复发|改变|变化|突发|完成|(?:\d+|[一二两三四五六七八九十半数几多]+)\s*(?:小时|天|日|周|月|剂)后?)/;

export const DEFAULT_ACTIONABLE_FOLLOWUP_SAFETY_NET =
  "若主要症状持续不缓解、明显加重或出现新的异常表现，请及时复诊；如出现突发剧烈症状、意识改变、呼吸困难、活动性出血或新发神经功能异常，应立即急诊评估。";

/**
 * A safety net is only actionable when it contains both a patient-facing action and a concrete
 * trigger or time boundary. A restatement such as “病历已记录头痛阳性” is clinical context, not a
 * follow-up plan.
 */
export function isActionableFollowupSafetyNet(value: unknown): boolean {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length >= 10 && FOLLOWUP_ACTION.test(text) && FOLLOWUP_TRIGGER.test(text);
}

export function ensureActionableFollowupSafetyNet(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (isActionableFollowupSafetyNet(text)) return text;
  return [text, DEFAULT_ACTIONABLE_FOLLOWUP_SAFETY_NET].filter(Boolean).join(" ");
}

/**
 * M03 safety-net wording is a server-owned care boundary, not a diagnostic inference. Normalize it
 * before structural validation and independent review so an otherwise valid diagnosis cannot burn
 * repeated model repairs merely because a follow-up sentence omitted its action or trigger. The
 * transform is sentinel-scoped, preserves every other clinical field and is idempotent.
 */
export function applyActionableFollowupSafetyNetContract(content: string): string {
  return content.replace(
    /<!-- DIAGNOSIS_JSON_START -->\s*([\s\S]*?)\s*<!-- DIAGNOSIS_JSON_END -->/g,
    (match, jsonText: string) => {
      try {
        const parsed = JSON.parse(jsonText) as Record<string, unknown>;
        const rawManagement = parsed.management;
        const management = rawManagement && typeof rawManagement === "object" && !Array.isArray(rawManagement)
          ? rawManagement as Record<string, unknown>
          : {};
        parsed.management = {
          ...management,
          followupSafetyNet: ensureActionableFollowupSafetyNet(management.followupSafetyNet),
        };
        return `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(parsed, null, 2)}\n<!-- DIAGNOSIS_JSON_END -->`;
      } catch {
        return match;
      }
    },
  );
}

const MENSTRUAL_DISEASE = /^(?:月经(?:先期|后期|先后无定期|先后不定期|过多|过少)|经期延长|经间期出血|痛经|经行[\u4e00-\u9fff]{1,6})$/u;
export const MENSTRUAL_CYCLE_FOLLOWUP = "月经的变化要按月经周期观察：请在下次月经来潮时及经净后复诊，一般连续调理观察3个月经周期。";
/** 主诉本身是按月经周期出现的表现（经期腹痛、月经量多、经期延长…）：病名是癥瘕、虚劳也按周期复诊（第四十六轮新病历 n22：子宫肌瘤「经期腹痛加重半年」写服完 7 剂复诊）。 */
const MENSTRUAL_CHIEF_COMPLAINT = /经期|月经|经行|经量|痛经|经间期/u;
export function menstrualCycleReviewApplies(tcmDiseaseName: unknown, chiefComplaint: string): boolean {
  // 闭经无可预测的下次行经，崩漏需按出血和评估去向安排。
  if (tcmDiseaseName === "闭经" || tcmDiseaseName === "崩漏") return false;
  return (typeof tcmDiseaseName === "string" && MENSTRUAL_DISEASE.test(tcmDiseaseName.trim())) ||
    MENSTRUAL_CHIEF_COMPLAINT.test(chiefComplaint);
}
