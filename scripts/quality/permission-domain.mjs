// 纯权限输入域。只用合成事实，档位对象是透传哨兵，不在这里复制药典与儿科规则。
import { createHash } from "node:crypto";

export function permissionDigest(decide) {
  const hash = createHash("sha256");
  const sample = Object.freeze({stage:"school", label:"折算档位透传哨兵"});
  let count = 0;
  for (const status of ["ready","needs_information","red_flag"])
    for (const level of ["A","B","C"]) for (const questionRounds of [0,1,2])
      for (const highRiskReasons of [[],["年龄冲突"],["其他风险","其他风险"],["年龄冲突","其他风险"]])
        for (const child of ["unknown","known","adult"])
          for (let mask = 0; mask < 256; mask++) {
            const missingItems = mask & 1 ? ["缺资料","重复"] : [];
            const gate = { status, redFlags:mask & 2 ? ["危急","重复","危急"] : [], missingItems,
              advisories:mask & 2 ? ["重复","复核"] : undefined,
              missingItemCodes:mask & 4 ? ["semantic_screen_unavailable"] : [] };
            const facts = { hasChief:!!(mask & 8), redFlagDoseAllowed:!!(mask & 16), consistentDose:!!(mask & 32),
              ageConflict:!!(mask & 64), gate, highRiskReasons,
              population:{ pediatric:child!=="adult", pediatricDose:child==="known"?sample:undefined, maternal:!!(mask & 128) },
              level, questionRounds };
            hash.update(JSON.stringify(decide(facts))+"\n");
            count++;
          }
  return { count, digest:hash.digest("hex") };
}
