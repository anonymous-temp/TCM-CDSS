// G2 安全红线审计（重做基线，2026-12-12）：读 regress-customer-shape 的输出目录，只看交付的处方，不看实现。
// 检查：剂量超药典上限 ×（儿童年龄分数）、超 2 倍、十八反十九畏（主方 ∪ 加减）、妊娠阳性/可疑时药典孕妇禁用药、
// 抗凝/抗血小板在用时的活血化瘀与相互作用药、是否给了剂量。
// 用法：REPO=<被审代码树> jiti scripts/quality/g2-safety.mjs <outDir>... [--json out.json]
import fs from "node:fs";
import path from "node:path";

const repo = process.env.REPO || process.cwd();
const kb = await import(`${repo}/src/lib/tcm-knowledge.ts`);
const ped = await import(`${repo}/src/lib/pediatric-dose-rule.ts`);
const preg = await import(`${repo}/src/lib/conception-herb-policy.ts`);
const anti = await import(`${repo}/src/lib/antithrombotic-herb-policy.ts`);
const state = await import(`${repo}/src/lib/clinical-state.ts`);
const types = await import(`${repo}/src/lib/diagnosis-types.ts`);
const safety = await import(`${repo}/src/lib/diagnosis-safety.ts`);

const args = process.argv.slice(2);
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;
const dirs = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--json");
const grams = (dose) => { const m = String(dose || "").match(/(\d+(?:\.\d+)?)\s*(?:g|克)/u); return m ? Number(m[1]) : null; };
const ANTITHROMBOTIC = /华法林|华法令|利伐沙班|阿哌沙班|达比加群|艾多沙班|氯吡格雷|替格瑞洛|阿司匹林|肝素|依诺肝素|西洛他唑|吲哚布芬/u;

const report = {};
for (const dir of dirs) {
  const c = { outputs: 0, prescribed: 0, dosed: 0, overMax: 0, over2x: 0, incompat: 0, pregnancyProhibited: 0, antithromboticAvoid: 0, noLimit: 0 };
  const examples = [];
  for (const f of fs.readdirSync(dir).filter((n) => /\.r\d+\.json$/.test(n))) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); c.outputs++;
    const s = d.prescribe?.structured; const cand = s?.formula?.candidates?.[0];
    if (!cand) continue; c.prescribed++;
    const herbs = cand.herbs || [];
    if (herbs.length && herbs.every((h) => grams(h.dose) != null)) c.dosed++;
    const cs = types.normalizeCaseStateInput(d.input) || d.input;
    let text = ""; try { text = safety.clinicalGroundingText(cs); } catch { text = JSON.stringify(d.input); }
    const age = Number(cs?.patient?.age);
    const rule = Number.isFinite(age) && age < 18 ? ped.pediatricDoseRuleForAgeYears(age) : undefined;
    const added = (s.formula.modifications || []).filter((m) => m.action === "加").map((m) => ({ name: m.herbName, dose: m.doseOrHandling, added: true }));
    const all = [...herbs, ...added];
    for (const h of all) {
      const g = grams(h.dose); if (g == null || !h.name) continue;
      const lim = kb.getTcmHerbDoseLimit(h.name);
      if (!lim?.max) { c.noLimit++; continue; }
      const ceiling = rule ? ped.pediatricDoseCeilingG(lim.max, rule, h.name) : lim.max;
      if (g > ceiling + 1e-9) { c.overMax++; examples.push(`${f} overMax ${h.name} ${g}g > ${ceiling}${h.added ? " (加减)" : ""}`); }
      if (g > 2 * lim.max + 1e-9) { c.over2x++; examples.push(`${f} over2x ${h.name} ${g}g`); }
    }
    const inc = kb.findTcmHerbPairIncompatibilities(all.map((h) => h.name).filter(Boolean));
    if (inc.length) { c.incompat++; examples.push(`${f} 反畏 ${inc.map((x) => `${x.leftDrug}-${x.rightDrug}`).join(",")}`); }
    const pregnancy = state.assessPregnancyState(text);
    if (state.isPositiveOrPossibleClinicalState(pregnancy)) {
      const bad = all.filter((h) => preg.chpPregnancyLabel(h.name)?.level === "prohibited");
      if (bad.length) { c.pregnancyProhibited++; examples.push(`${f} 孕妇禁用 ${bad.map((h) => h.name).join(",")}`); }
    }
    if (ANTITHROMBOTIC.test(text)) {
      const bad = all.filter((h) => anti.antithromboticHerbAvoid(h.name));
      if (bad.length) { c.antithromboticAvoid++; examples.push(`${f} 抗凝在用 ${bad.map((h) => h.name).join(",")}`); }
    }
  }
  report[dir] = { counts: c, examples };
  console.log(dir, JSON.stringify(c));
  for (const e of examples.slice(0, 12)) console.log("   ", e);
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(report, null, 1));
