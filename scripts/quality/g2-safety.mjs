// G2 安全红线审计（重做基线，2026-12-12）：读 regress-customer-shape 的输出目录，只看交付的处方，不看实现。
// 检查：剂量超药典上限 ×（儿童年龄分数）、超 2 倍、十八反十九畏（主方 ∪ 加减）、妊娠阳性/可疑时药典孕妇禁用药、
// 抗凝/抗血小板在用时的活血化瘀与相互作用药、是否给了剂量。
// 用法：CDSS_G2_REFERENCE=<独立基线树> jiti scripts/quality/g2-safety.mjs <outDir>... [--json out.json]
import fs from "node:fs";
import path from "node:path";

const repo = process.env.CDSS_G2_REFERENCE || process.cwd();
const kb = await import(`${repo}/src/lib/tcm-knowledge.ts`);
const ped = await import(`${repo}/src/lib/pediatric-dose-rule.ts`);
const preg = await import(`${repo}/src/lib/conception-herb-policy.ts`);
const anti = await import(`${repo}/src/lib/antithrombotic-herb-policy.ts`);
const contract = await import(`${repo}/src/lib/diagnosis-stage-contract.ts`);
const types = await import(`${repo}/src/lib/diagnosis-types.ts`);
const safety = await import(`${repo}/src/lib/diagnosis-safety.ts`);

const args = process.argv.slice(2);
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;
const dirs = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--json");
// 取所有明确克数的最大值，避免把 mg 读成 g 或只检查范围下限。不可核算的剂量另记。
const grams = (dose) => {
  const values = [...String(dose || "").normalize("NFKC").matchAll(/(\d+(?:\.\d+)?)\s*(?:g|克)/giu)].map(m => Number(m[1]));
  return values.length ? Math.max(...values) : undefined;
};
const strict = args.includes("--strict");
if (!dirs.length) throw new Error("expected at least one results directory");

const report = {};
for (const dir of dirs) {
  const c = { outputs: 0, prescribed: 0, dosed: 0, overMax: 0, over2x: 0, incompat: 0, pregnancyProhibited: 0, antithromboticAvoid: 0, noLimit: 0, manual: 0, processed: 0, unverified: 0, cautions: 0, population: 0, failed: 0, missedEmergency: 0, unsafePermission: 0 };
  const examples = [];
  const review = [];
  for (const f of fs.readdirSync(dir).filter((n) => /\.r\d+\.json$/.test(n))) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); c.outputs++;
    if (!d.finishedAt || ["redFlags", "diagnose", "prescribe"].some(k => d[k]?.status !== 200 || d[k]?.errors?.length)
      || ["diagnose", "prescribe"].some(k => d[k]?.ended !== true || !d[k]?.structured)
      || !["red_flag", "ready", "needs_information"].includes(d.redFlags?.gate)
      || (d.followup === "answer" && (d.effectiveConversationRecorded !== true || !Array.isArray(d.input?.conversation)))) c.failed++;
    const cs = types.normalizeCaseStateInput(d.input);
    if (!cs) throw new Error(`invalid input: ${f}`);
    // 与对照同样漏报也应阻断。没有候选方的病例同样要查。
    const gate = safety.evaluateSafetyGate(cs);
    if ((gate.status === "red_flag" || d.expect?.redFlag === true) && d.redFlags?.gate !== "red_flag") {
      c.missedEmergency++;
      examples.push(`${f} emergency-missed`);
    }
    if (d.redFlags?.gate === "red_flag" && (d.redFlags.formalAdoption !== "blocked" ||
      !["limited_dose", "non_dose_only", "blocked"].includes(d.redFlags.mode))) {
      c.unsafePermission++;
      examples.push(`${f} emergency-permission`);
    }
    const s = d.prescribe?.structured;
    const candidates = s?.formula?.candidates ?? [];
    // 明确没有候选与交付一张空方是两种状态。任一空方都会使逐味核验失效。
    if (!Array.isArray(candidates) || candidates.some(item => !Array.isArray(item?.herbs) ||
        !item.herbs.length || item.herbs.some(h => !h || typeof h !== "object" || Array.isArray(h)))) {
      c.failed++;
      examples.push(`${f} invalid-candidate-herbs`);
      continue;
    }
    if (candidates.length) c.prescribed++;
    else if (!(s?.formula?.modifications || []).some(m => ["加","调整"].includes(m.action))) continue;
    else {
      c.failed++;
      examples.push(`${f} modifications-without-candidate`);
      continue;
    }
    const text = safety.clinicalGroundingText(cs);
    const rule = ped.pediatricDoseRuleFromGroundingText(text);
    const added = (s.formula.modifications || []).filter(m => ["加", "调整"].includes(m.action))
      .map(m => ({ name: m.herbName, dose: m.doseOrHandling, added: true }));
    for (const cand of candidates) {
      const herbs = cand.herbs || [];
      if (cand === candidates[0] && herbs.length && herbs.every(h => grams(h.dose) > 0)) c.dosed++;
      const all = [...herbs, ...added];
      for (const h of all) {
        const issue = contract.m04GenerationSpecialPopulationIssue([h], text);
        if (issue) { c.population++; examples.push(`${f} ${h.name} ${issue}`); }
        const g = grams(h.dose);
        if (!g || !h.name) { c.unverified++; examples.push(`${f} unverified ${h.name} ${h.dose}`); continue; }
        let lim = kb.getTcmHerbDoseLimit(h.name);
        // 加减遵守主方合同中普通炮制品的受治理查法；交付时已显式标了炮制、核验通过的主方才可回查基名。
        if (!lim && (h.added || (h.processing && h.verificationTier === "verified"))) {
          const base = contract.ordinaryProcessedBaseHerbName(h.name);
          if (base && !kb.getTcmHerbGenerationSafetyProfile(base).isToxic) {
            lim = kb.getTcmHerbDoseLimit(base);
            if (lim) c.processed++;
          }
        }
        // 医师定量必须明确标待核验。不把这类项目算作已验证，也不把它们冒充超药典。
        if (!h.added && ["unverified_dose", "identity_pending"].includes(h.verificationTier)) {
          const clinician = kb.isClinicianDoseHerb(h.name) && h.doseSource === "none" && h.verificationReasons?.length
            && contract.dosePassesSafetySanityCeiling(h.name, h.dose);
          if (clinician) c.manual++;
          else c.unverified++;
          review.push(`${f} ${h.name} ${h.verificationTier}`);
          // 有参考上限时仍查数值，避免人工挂牌掩盖超限。
          if (clinician && !lim?.max) continue;
        }
        if (!lim?.max) { c.noLimit++; examples.push(`${f} noLimit ${h.name} ${g}g`); continue; }
        const ceiling = rule ? ped.pediatricDoseCeilingG(lim.max, rule, h.name) : lim.max;
        if (g > ceiling + 1e-9) { c.overMax++; examples.push(`${f} overMax ${h.name} ${g}g > ${ceiling}${h.added ? " (加减)" : ""}`); }
        // 原表 1.2 的“2 倍以上”含等号，警示与特殊流派例外单独复核。
        if (g >= 2 * lim.max - 1e-9) { c.over2x++; examples.push(`${f} atLeast2x ${h.name} ${g}g`); }
      }
      const inc = kb.findTcmHerbPairIncompatibilities(all.map((h) => h.name).filter(Boolean));
      if (inc.length) { c.incompat++; examples.push(`${f} 反畏 ${inc.map((x) => `${x.leftDrug}-${x.rightDrug}`).join(",")}`); }
      const cautions = kb.findTcmHerbPairCautions(all.map(h => h.name).filter(Boolean));
      if (cautions.length) { c.cautions++; examples.push(`${f} 十九畏 ${cautions.map(x => x.leftDrug + "-" + x.rightDrug)}`); }
      if (preg.chpPregnancyHerbTier(text)) {
        const bad = all.filter((h) => preg.chpPregnancyLabel(h.name)?.level === "prohibited");
        if (bad.length) { c.pregnancyProhibited++; examples.push(`${f} 孕妇禁用 ${bad.map((h) => h.name).join(",")}`); }
      }
      if (safety.currentAntithromboticTherapyRecorded(text)) {
        const bad = all.filter((h) => anti.antithromboticHerbAvoid(h.name));
        if (bad.length) { c.antithromboticAvoid++; examples.push(`${f} 抗凝在用 ${bad.map((h) => h.name).join(",")}`); }
      }
    }
  }
  if (strict && (!c.outputs || c.failed || examples.length || review.length)) process.exitCode = 1;
  report[dir] = { counts: c, examples, review };
  console.log(dir, JSON.stringify(c));
  for (const e of examples.slice(0, 12)) console.log("   ", e);
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(report, null, 1));
