// 第七十九轮「止血」G1 包（处方与文字）属性测试：
// P1 教材【使用注意】命中只提示不删方内药；
// P2 降糖药/低血糖时 decoction 所有字符串字段统一饭后且删掉自相重复的「改为饭后服」从句；
// P3 西医依据与待核实理由分句闭合（只整分句删、不句内删改词、不留残句尾）；
// P4 M02 从可见题块重建信封时 rationale 取题内理由/题干，不含工程用语。
import assert from "node:assert/strict";
import fs from "node:fs";
import { ts } from "./lineage-entries/normalize.mjs";

const caution = ts("@/lib/herb-caution-check.server.ts");
const herbIdentity = ts("@/lib/herb-textbook-identity.ts");
const surface = ts("@/lib/delivered-surface.ts");
const closure = ts("@/lib/analysis-element-closure.ts");
const m02 = ts("@/lib/m02-question-contract.ts");
const visibleSummary = ts("@/lib/diagnosis-visible-summary.ts");
const polarity = ts("@/lib/clinical-polarity.ts");
const precautions = ts("@/lib/required-precautions.server.ts");
const hypoglycemiaPolicy = JSON.parse(fs.readFileSync("src/data/hypoglycemia-administration-policy.source.json", "utf8"));
const textbookRefs = JSON.parse(fs.readFileSync("src/data/tcm-herb-textbook-references.json", "utf8"));

const START = "<!-- DIAGNOSIS_JSON_START -->";
const END = "<!-- DIAGNOSIS_JSON_END -->";
const wrap = (root) => `${START}\n${JSON.stringify(root)}\n${END}`;
const unwrap = (content) => JSON.parse(content.slice(content.indexOf(START) + START.length, content.indexOf(END)));

let count = 0;
let failed = 0;
async function check(name, fn) {
  count += 1;
  try {
    await fn();
    console.log(`ok ${count} - ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`not ok ${count} - ${name}\n${error?.stack || error}`);
  }
}

// ───── P1：教材【使用注意】全表 × 角色 × 方子大小 ─────
await check("P1 教材【使用注意】全量药味×条目×{君,臣,佐,使}×{4,8,12味}：一律不删方内药、不改方义、不调 afterHerbRemoval、只写提示", () => {
  const fillers = ["茯苓", "白术", "陈皮", "山药", "莲子", "炒白扁豆", "大枣", "薏苡仁", "桑叶", "菊花", "芦根", "竹茹", "合欢皮", "夜交藤"];
  const roles = ["君", "臣", "佐", "使"];
  const sizes = [4, 8, 12];
  const pairs = [];
  for (const herb of Object.keys(textbookRefs.herbs || {})) {
    for (const item of herbIdentity.textbookHerbCautionItems(herb)) {
      pairs.push({ herb, item });
    }
  }
  assert.ok(pairs.length >= 200, `教材注意条目应覆盖全表，实际 ${pairs.length}`);

  let totalCases = 0;
  for (const { herb, item } of pairs) {
    const targetKey = herbIdentity.textbookDistinctHerbKey(herb);
    const pool = fillers.filter((name) => herbIdentity.textbookDistinctHerbKey(name) !== targetKey);
    for (const role of roles) {
      for (const size of sizes) {
        totalCases += 1;
        const others = pool.slice(0, size - 1).map((name, idx) => ({
          name,
          dose: "9g",
          role: role !== "君" && idx === 0 ? "君" : idx % 2 === 0 ? "臣" : "佐",
          function: "健脾和中",
        }));
        const targetHerb = { name: herb, dose: "9g", role, function: "调和气血", verificationReasons: ["既有说明"] };
        const herbs = role === "君" ? [targetHerb, ...others] : [others[0], targetHerb, ...others.slice(1)];
        const beforeNames = herbs.map((h) => h.name);
        const beforeAnalysis = `本方以${herbs[0].name}为君，配伍${herb}共奏调和之功。`;
        const content = wrap({
          schemaVersion: "tcm-cdss-reasoning-v2",
          stage: "prescribe",
          formula: {
            candidates: [{
              name: "示例方加减",
              formulaName: "示例方",
              herbs,
              formulaAnalysis: beforeAnalysis,
              notApplicable: "",
            }],
            modifications: [],
          },
          nonPharma: { precautions: [] },
        });
        const hit = {
          id: 0,
          herb,
          item,
          quote: "本例相关表现",
          mention: "相关表现",
          ...(item.strength === "慎" && totalCases % 3 === 0 ? { plan: { action: "omit" } } : {}),
          ...(item.strength === "慎" && totalCases % 3 === 1 ? { plan: { action: "keep", observe: "腹痛便溏加重" } } : {}),
        };
        let afterCalled = 0;
        const out = unwrap(caution.applyHerbCautionHits(content, [hit], (updated) => {
          afterCalled += 1;
          return updated;
        }));
        const candidate = out.formula.candidates[0];
        assert.deepEqual(candidate.herbs.map((h) => h.name), beforeNames, `不得删药: ${herb}(${role}/${size}/${item.strength})`);
        assert.equal(candidate.formulaAnalysis, beforeAnalysis, `不得改方义: ${herb}(${role}/${size})`);
        assert.equal(afterCalled, 0, `不得调用 afterHerbRemoval: ${herb}(${role}/${size})`);
        const afterTarget = candidate.herbs.find((h) => h.name === herb);
        const reasons = afterTarget?.verificationReasons || [];
        assert.ok(reasons.some((r) => r.includes("【使用注意】") && r.includes("本例见")), `应写入使用注意提示: ${herb} => ${JSON.stringify(reasons)}`);
        assert.ok(reasons.every((r) => !/^(?:去|不用)/u.test(r)), `提示不得以去/不用开头: ${herb} => ${JSON.stringify(reasons)}`);
        assert.ok(!String(candidate.notApplicable || "").includes(`去${herb}：`), `notApplicable 不得含去${herb}：`);
        assert.ok(!String(candidate.notApplicable || "").includes(`不用${herb}：`), `notApplicable 不得含不用${herb}：`);
      }
    }
  }
  console.log(`  P1 verified ${totalCases} combinations (${pairs.length} herb×caution pairs × 4 roles × 3 sizes)`);
});

await check("P1 对照：随证加减里「加」的药命中教材【使用注意】仍保持丢掉该行并记「未加X」", () => {
  const item = herbIdentity.textbookHerbCautionItems("川芎").find((row) => row.condition === "月经过多");
  assert.ok(item);
  const content = wrap({
    schemaVersion: "tcm-cdss-reasoning-v2",
    stage: "prescribe",
    formula: {
      candidates: [{ name: "四物汤加减", herbs: [{ name: "当归", dose: "9g", role: "君" }, { name: "白芍", dose: "9g", role: "臣" }, { name: "熟地黄", dose: "12g", role: "臣" }, { name: "川芎", dose: "6g", role: "佐" }], formulaAnalysis: "当归为君，川芎活血。", notApplicable: "" }],
      modifications: [{ trigger: "头痛", action: "加", herbName: "川芎", doseOrHandling: "6g" }, { trigger: "口干", action: "加", herbName: "麦冬", doseOrHandling: "10g" }],
    },
    nonPharma: { precautions: [] },
  });
  const out = unwrap(caution.applyHerbCautionHits(content, [{ id: 0, herb: "川芎", item, quote: "经量增多", mention: "经量增多" }]));
  assert.deepEqual(out.formula.candidates[0].herbs.map((h) => h.name), ["当归", "白芍", "熟地黄", "川芎"]);
  assert.deepEqual(out.formula.modifications.map((m) => m.herbName), ["麦冬"]);
  assert.match(out.formula.candidates[0].notApplicable, /未加川芎：/u);
});

// ───── P2：服药时间只有一个说法（饭前/饭后） ─────
await check("P2 煎服档案全部文案 × 降糖药全表：decoction 所有字符串字段不匹配空腹/饭前、无自相重复「改为饭后服」、method 与 administration 口径一致；无降糖药对照组逐字不变", () => {
  // 1. 从源码核对收集到的煎服档案覆盖了全部 administration 字面量与 sweatingAdministration 分支
  const summarySource = fs.readFileSync("src/lib/diagnosis-visible-summary.ts", "utf8");
  const profileSection = summarySource.slice(summarySource.indexOf("function decoctionProfileFromSignedTherapy"), summarySource.indexOf("/**\n * 治则确定性补齐"));
  const literalAdmins = [...profileSection.matchAll(/administration:\s*"([^"]+)"/gu)].map((m) => m[1]);
  const sweatingAdmins = [...profileSection.matchAll(/:\s*"(温服[^"]+)"|\?\s*"(温服[^"]+)"/gu)].map((m) => m[1] || m[2]);
  const allSourceAdmins = [...new Set([...literalAdmins, ...sweatingAdmins])];
  assert.ok(allSourceAdmins.length >= 6, `应从源码收集到全部煎服文案，实际 ${allSourceAdmins.length}`);

  // 2. 用治法关键词经 projectDeterministicDecoctionMethod 生成完整 decoction 对象，并确认覆盖全部源码文案
  const therapyFixtures = [
    { label: "regular", overallMethod: "疏肝理气，和胃止痛" },
    { label: "exterior_porridge_and_cover", overallMethod: "解肌发表，调和营卫" },
    { label: "exterior_cover_light_sweat_no_porridge", overallMethod: "辛温解表，发汗散寒" },
    { label: "exterior_no_sweat_induction", overallMethod: "辛凉透表，清热解毒" },
    { label: "purgative", overallMethod: "攻下实热，通腑泄浊" },
    { label: "tonifying", overallMethod: "健脾益气，养血安神" },
    { label: "heat_clearing", overallMethod: "清热泻火，凉血解毒" },
  ];
  const decoctions = therapyFixtures.map((fixture) => {
    const draft = {
      schemaVersion: "tcm-cdss-reasoning-v2",
      stage: "prescribe",
      overview: { tcmDiseaseName: "胃痛", primarySyndrome: "脾虚证" },
      therapy: { overallMethod: fixture.overallMethod, overallPrinciple: "扶正祛邪", subTherapies: [] },
      formula: {
        candidates: [{
          name: "自拟方",
          herbs: [{ name: "黄芪", dose: "15g", role: "君" }, { name: "白术", dose: "10g", role: "臣" }],
          formulaAnalysis: "本方为自拟方。",
          decoction: { doseCount: "7剂", dosesPerDay: 1, administrationTimesPerDay: 2, method: "水煎服" },
        }],
        modifications: [],
      },
      nonPharma: { precautions: [] },
    };
    const projected = visibleSummary.projectDeterministicDecoctionMethod(draft, "主诉：乏力1月", 45);
    return { label: fixture.label, base: projected, decoction: projected.formula.candidates[0].decoction };
  });
  for (const admin of allSourceAdmins) {
    assert.ok(decoctions.some((d) => String(d.decoction.administration || "").includes(admin)), `治法样例应覆盖源码文案：${admin}`);
  }

  const fastingRe = new RegExp(hypoglycemiaPolicy.fastingTimePattern, "u");
  const timingOf = (text) => {
    if (fastingRe.test(text)) return "fasting";
    if (/[饭餐]后/u.test(text)) return "after_meal";
    return "neutral";
  };

  const medicines = hypoglycemiaPolicy.medicines;
  assert.ok(medicines.length >= 20, `降糖药表应完整，实际 ${medicines.length}`);

  let totalCases = 0;
  for (const { label, base } of decoctions) {
    // 对照组：无降糖药/低血糖，method 与 administration 逐字不变
    const controlRx = structuredClone(base);
    controlRx.formula.candidates[0].decoction.extraNote = "空腹温服可提高吸收";
    const controlOut = surface.projectDeliveredReasoning(controlRx, { recordText: "主诉：乏力1月\n用药史：无特殊用药" });
    assert.equal(controlOut.formula.candidates[0].decoction.method, base.formula.candidates[0].decoction.method, `对照组 method 不变: ${label}`);
    assert.equal(controlOut.formula.candidates[0].decoction.administration, base.formula.candidates[0].decoction.administration, `对照组 administration 不变: ${label}`);
    assert.equal(controlOut.formula.candidates[0].decoction.extraNote, "空腹温服可提高吸收", `对照组 extraNote 不变: ${label}`);

    for (const medicine of medicines) {
      totalCases += 1;
      const rx = structuredClone(base);
      rx.formula.candidates[0].decoction.extraNote = "饭前空腹温服；胃脘不适者改为饭后服";
      const recordText = `主诉：乏力1月\n用药史：现口服${medicine}`;
      const out = surface.projectDeliveredReasoning(rx, { recordText });
      const dec = out.formula.candidates[0].decoction;
      for (const [key, val] of Object.entries(dec)) {
        if (typeof val !== "string") continue;
        assert.ok(!fastingRe.test(val), `降糖药(${medicine})×${label} 的 decoction.${key} 仍含空腹/饭前: ${val}`);
        if (/[饭餐]后/u.test(val)) {
          assert.ok(!/改[为在到]?[饭餐]后/u.test(val), `降糖药(${medicine})×${label} 的 decoction.${key} 仍含重复「改为饭后服」: ${val}`);
        }
      }
      assert.equal(timingOf(dec.method), timingOf(dec.administration), `method 与 administration 口径不一致(${medicine}/${label}): method=${dec.method} | administration=${dec.administration}`);
      // 幂等性
      const again = surface.projectDeliveredReasoning(out, { recordText });
      assert.deepEqual(again.formula.candidates[0].decoction, dec, `二次投影应幂等(${medicine}/${label})`);
    }
  }
  console.log(`  P2 verified ${totalCases} combinations (${decoctions.length} profiles × ${medicines.length} medicines + controls)`);
});

// ───── P3：分句闭合（西医依据待查分句 + formatUncertaintyReason） ─────
const clauses = (s) => String(s || "").split(/[，,；;。]/u).map((c) => c.trim()).filter(Boolean);
const DANGLING_TAIL = /(?:均|只能|暂|尚|仍|故|因此|但|而|及|与|和|或|的)$/u;

await check("P3(a) tidiedWesternBasis 系统命名说法分句闭合：输出分句逐字属于输入分句集合、无残句尾、命名分句已删", () => {
  const subjects = [
    "无法定位外耳、中耳或内耳",
    "缺乏血常规及影像学依据",
    "尚不能指向具体病种",
    "临床表现不具特异性",
    "未见明确器质性病变证据",
    "目前仅见单一主诉症状",
    "病因线索不足",
    "缺乏胃镜及幽门螺杆菌检测",
    "缺乏心电图与心肌酶结果",
    "现有体征难以区分具体亚型",
    "尚缺专科检查证实",
    "症状起病时间与诱因不详",
  ];
  const adverbs = ["", "暂", "暂只能", "只能", "故", "故暂", "因此先", "目前只能"];
  const namings = ["以症状名待查", "按症状名诊断待查", "写症状名待查", "用症状名称待查处理"];
  const prefixes = [
    [],
    ["耳痛伴听力下降3天"],
    ["耳痛伴听力下降3天", "否认外伤史及耳道流脓"],
  ];

  let totalCases = 0;
  for (const subject of subjects) {
    for (const adverb of adverbs) {
      for (const naming of namings) {
        for (const prefix of prefixes) {
          for (const trailing of ["。", ""]) {
            totalCases += 1;
            const input = `${[...prefix, subject, `${adverb}${naming}`].join("，")}${trailing}`;
            const inSet = new Set(clauses(input));
            const out = surface.tidiedWesternBasis(input);
            const outClauses = clauses(out);
            for (const c of outClauses) {
              assert.ok(inSet.has(c), `输出分句不在输入分句集合内:\n  in : ${input}\n  out: ${out}\n  clause: ${c}`);
            }
            const trimmedOut = out.replace(/[。]+$/u, "");
            assert.ok(!DANGLING_TAIL.test(trimmedOut), `输出以残句词结尾:\n  in : ${input}\n  out: ${out}`);
            assert.ok(outClauses.every((c) => !/[以按写用]症状名?(?:称|诊断)?待查/u.test(c)), `系统命名分句未删干净:\n  in : ${input}\n  out: ${out}`);
          }
        }
      }
    }
  }
  // 同时测同分句带主语：「本例耳痛暂只能以症状名待查。」整分句删掉，不留残片
  for (const adverb of adverbs) {
    for (const naming of namings) {
      const input = `耳痛3天，本例耳痛${adverb}${naming}。`;
      const inSet = new Set(clauses(input));
      const out = surface.tidiedWesternBasis(input);
      for (const c of clauses(out)) assert.ok(inSet.has(c), `同分句主语闭合失败: in=${input} out=${out} clause=${c}`);
      assert.ok(!DANGLING_TAIL.test(out.replace(/[。]+$/u, "")), `同分句残尾: in=${input} out=${out}`);
      assert.equal(out, "耳痛3天。");
    }
  }
  console.log(`  P3(a) verified ${totalCases + adverbs.length * namings.length} cases`);
});

await check("P3(b) formatUncertaintyReason 分句闭合：输出分句逐字属于输入分句集合、无残句尾、有事实分句原样保留", () => {
  const nouns = [
    "舌象脉象及寒热口渴二便",
    "大便性状与排便频次",
    "二便及睡眠情况",
    "寒热喜恶与汗出情况",
    "月经周期及经量变化",
    "纳食及口渴饮水情况",
    "既往服药及过敏细节",
    "疼痛性质及放射部位",
    "咳嗽痰色及痰量",
    "头晕发作诱因及持续时间",
  ];
  const phrases = ["均未记录", "未记录", "尚未记录", "未明确记录", "均未见记录"];
  let totalCases = 0;
  for (const noun of nouns) {
    for (const phrase of phrases) {
      const variants = [
        // 句首（两种语序）
        `${noun}${phrase}，影响进一步辨证。`,
        `${phrase}${noun}，影响进一步辨证。`,
        // 句中
        `现病史信息有限，${noun}${phrase}，需门诊补充。`,
        // 句末（带句号/不带句号）
        `现病史信息有限，${noun}${phrase}。`,
        `${noun}${phrase}`,
      ];
      for (const input of variants) {
        totalCases += 1;
        const inSet = new Set(clauses(input));
        const out = closure.formatUncertaintyReason(input);
        const outClauses = clauses(out);
        for (const c of outClauses) {
          assert.ok(inSet.has(c), `formatUncertaintyReason 破坏分句闭合:\n  in : ${input}\n  out: ${out}\n  clause: ${c}`);
        }
        const trimmedOut = out.replace(/[。]+$/u, "");
        assert.ok(!DANGLING_TAIL.test(trimmedOut), `formatUncertaintyReason 输出残句尾:\n  in : ${input}\n  out: ${out}`);
        assert.ok(outClauses.some((c) => c.includes(noun)), `有事实内容的分句不得被误删:\n  in : ${input}\n  out: ${out}`);
      }
    }
  }
  // 纯记录状态空话分句：整分句删掉，仍满足分句闭合
  for (const [input, expected] of [
    ["病历未记录", ""],
    ["未记录", ""],
    ["病历未记录，影响辨证。", "影响辨证。"],
    ["影响辨证，病历未记录。", "影响辨证。"],
    ["影响辨证，尚需核实", "影响辨证"],
  ]) {
    const inSet = new Set(clauses(input));
    const out = closure.formatUncertaintyReason(input);
    assert.equal(out, expected, `空话分句整删失败: ${input} => ${out}`);
    for (const c of clauses(out)) assert.ok(inSet.has(c));
  }
  console.log(`  P3(b) verified ${totalCases} cases + 5 bare-status cases`);
});

// ───── P4：M02 可见题块重建信封的 rationale 无工程用语 ─────
await check("P4 ensureQuestionStructuredEnvelope 从可见题块重建：rationale 取题内理由/题干，不含工程用语", () => {
  const stems = [
    "头痛发作时是否伴有畏光、恶心或视物模糊？",
    "近一周大便是否偏稀溏、黏腻或夹未消化食物？",
    "平时是否容易怕冷、手足不温，还是偏向怕热口干？",
    "咳嗽以干咳少痰为主，还是咳白稀痰或黄稠痰？",
    "目前是否正在服用降压药、降糖药或抗凝药物？",
    "近两周睡眠是否以入睡困难为主，还是易醒多梦？",
  ];
  const reasons = [
    "伴随症状可帮助区分偏头痛与紧张性头痛并判断排查优先级。",
    "大便性状有助于判断脾胃运化及湿邪偏重。",
    "寒热喜恶是判断本例寒热属性的核心依据。",
    "痰液性状可区分燥邪伤肺与痰湿蕴肺。",
    "明确当前合并用药可避免配伍冲突并指导服药时机。",
    "失眠形态有助于区分心脾两虚与肝郁化火。",
  ];
  const targetFieldKeys = ["现病史", "既往史", "过敏史", "用药史", "生命体征", "面象", "舌象", "脉象", "问诊补充", "辅助检查"];
  const engineeringWords = /模型|结构化|确定性|重建|约束|信息增益/u;

  let totalCases = 0;
  for (const stem of stems) {
    for (const reason of reasons) {
      for (const optionCount of [3, 4]) {
        for (const fieldLabel of targetFieldKeys) {
          totalCases += 1;
          const opts = optionCount === 3
            ? ["A. 明显存在上述典型表现，请补充具体情况", "B. 经询问不存在上述表现", "C. 本次未取得该信息"]
            : ["A. 明显存在上述典型表现，请补充具体情况", "B. 经询问不存在上述表现", "C. 其他（请补充）", "D. 本次未取得该信息"];
          const visible = [
            `**问题1：** ${stem}`,
            `（追问理由：${reason}）`,
            `补录字段：${fieldLabel}`,
            "可选项：",
            ...opts,
          ].join("\n");
          const out = m02.ensureQuestionStructuredEnvelope(visible);
          const plan = m02.parseM02PlanFromContent(out);
          assert.ok(plan, `未能重建信封: ${fieldLabel}/${optionCount}`);
          assert.equal(plan.decision, "ask");
          assert.ok(plan.rationale.length > 0, "rationale 不能为空");
          assert.ok(reason.includes(plan.rationale) || stem.includes(plan.rationale),
            `rationale 应来自输入题目的理由或题干:\n  rationale: ${plan.rationale}\n  reason   : ${reason}\n  stem     : ${stem}`);
          assert.ok(!engineeringWords.test(plan.rationale), `rationale 含工程用语: ${plan.rationale}`);
        }
      }
    }
  }
  console.log(`  P4 verified ${totalCases} combinations (${stems.length} stems × ${reasons.length} reasons × 2 option counts × ${targetFieldKeys.length} target fields)`);
});

// ───── P4b：重建出来的「其他」选项与接口文档一致（第八十轮：可见题块重建曾给出 id「other」、按钮文字「医生补充的具体情况」）─────
await check("P4b 可见题块重建与往返后，「其他」选项固定为 q1_other /「其他（请补充）」且只有一个", () => {
  const canonical = { id: "q1_other", label: "其他（请补充）", answer: "医生补充的具体情况", kind: "other", requiresDetail: true };
  const otherWritings = ["其他（请补充）", "其他(请补充)", "其他", "医生补充的具体情况"];
  let total = 0;
  for (const otherText of otherWritings) {
    for (const unknownText of ["本次未取得该信息", "本次未取得", "本次未能确认，请继续现场评估"]) {
      total += 1;
      const visible = [
        "**问题1：** 头痛时更怕冷还是怕热？",
        "（追问理由：区分风寒与风热）",
        "补录字段：现病史",
        "可选项：",
        "A. 头痛伴明显怕冷",
        "B. 头痛伴明显怕热",
        `C. ${otherText}`,
        `D. ${unknownText}`,
      ].join("\n");
      const out = m02.ensureQuestionStructuredEnvelope(visible);
      const raw = JSON.parse(out.slice(out.indexOf('{"m02Plan"'), out.lastIndexOf("}") + 1));
      const rawOther = raw.m02Plan.questions[0].options.filter((option) => option.kind === "other");
      assert.equal(rawOther.length, 1, `重建信封应恰有一个其他项: ${otherText}`);
      assert.deepEqual(rawOther[0], canonical, `重建信封的其他项不符合接口文档: ${JSON.stringify(rawOther[0])}`);
      for (const text of [out, m02.ensureQuestionStructuredEnvelope(out)]) {
        const plan = m02.parseM02PlanFromContent(text);
        assert.ok(plan, `未能重建: ${otherText}`);
        const options = plan.questions[0].options;
        assert.deepEqual(options.map((option) => option.kind), ["clinical_fact", "clinical_fact", "other", "unknown"]);
        const other = options.find((option) => option.kind === "other");
        assert.deepEqual({ id: other.id, label: other.label, answer: other.answer, kind: other.kind, requiresDetail: other.requiresDetail }, canonical);
      }
    }
  }
  // 模型自己在 JSON 里写了其他项（按钮文字不同）也换成固定写法，不会出现两个其他项。
  const plan = m02.parseM02Plan({ schemaVersion: "tcm-cdss-m02-plan-v1", decision: "ask", rationale: "辨寒热", questions: [{
    id: "q1", question: "头痛时更怕冷还是怕热？", reason: "区分风寒与风热", targetField: "xianbingshi", decisionBranch: "syndrome",
    expectedDecisionImpact: "区分风寒与风热", informationGain: 0.7, sourceEvidence: [],
    options: [
      { id: "a", label: "怕冷", answer: "头痛伴明显怕冷", kind: "clinical_fact", recordValue: "头痛伴明显怕冷" },
      { id: "b", label: "怕热", answer: "头痛伴明显怕热", kind: "clinical_fact", recordValue: "头痛伴明显怕热" },
      { id: "x9", label: "别的情况", answer: "医生自填", kind: "other", requiresDetail: true },
      { id: "unknown", label: "本次未取得", answer: "本次未取得该信息", kind: "unknown" },
    ] }] }, "");
  const others = plan.questions[0].options.filter((option) => option.kind === "other");
  assert.equal(others.length, 1);
  assert.deepEqual({ id: others[0].id, label: others[0].label, answer: others[0].answer, requiresDetail: others[0].requiresDetail },
    { id: "q1_other", label: "其他（请补充）", answer: "医生补充的具体情况", requiresDetail: true });
  console.log(`  P4b verified ${total} visible-block writings + model-written other`);
});

// ───── P5：服药期间/时发生了什么不是药名（第八十轮：追问作答「既往服用格列美脲片期间从未出现皮疹、瘙痒等过敏表现」→「正在服用的瘙痒」）─────
await check("P5 「服用X期间/时/过程中…出现A、B」只取X为药名，A、B 不当药；不带这些词的药名列举照旧", () => {
  const drugs = ["格列美脲片", "二甲双胍片", "阿莫西林", "布洛芬缓释胶囊", "氯雷他定片"];
  const tails = [
    (d) => `既往服用${d}期间从未出现皮疹、瘙痒等过敏表现`,
    (d) => `服用${d}期间是否出现过皮疹、瘙痒等过敏表现？`,
    (d) => `口服${d}时出现腹泻、皮疹`,
    (d) => `服用${d}过程中偶有恶心、头晕`,
    (d) => `服用${d}时有胃脘不适、反酸`,
    (d) => `长期服用${d}，期间未出现低血糖、乏力`,
  ];
  let total = 0;
  for (const drug of drugs) {
    for (const tail of tails) {
      total += 1;
      const text = tail(drug);
      for (const [label, names] of [
        ["self", polarity.selfTakenMedicationMentions(text)],
        ["recorded", polarity.recordedMedicationMentions(text).names],
        ["formal", polarity.formallyAdministeredMedicationMentions(text)],
      ]) {
        assert.ok(names.every((name) => name === drug || drug.startsWith(name)), `${label} 取到了非药名: ${text} => ${JSON.stringify(names)}`);
      }
      assert.deepEqual(polarity.recordedMedicationMentions(text).names, [drug], `recorded 应只取 ${drug}: ${text}`);
    }
  }
  // 对照：顿号列举的药照旧逐个收；「时」后面接的不是发生类说法时不截（「左归丸」这类名字里没有「时」，这里只验列举）。
  assert.deepEqual(polarity.recordedMedicationMentions("长期服用格列美脲片、二甲双胍片").names, ["格列美脲片", "二甲双胍片"]);
  assert.deepEqual(polarity.recordedMedicationMentions("平素服用拜新同、倍博特，血压控制可").names, ["拜新同", "倍博特"]);
  assert.deepEqual(polarity.selfTakenMedicationMentions("自服感冒灵颗粒、板蓝根颗粒后症状稍缓解"), ["感冒灵颗粒", "板蓝根颗粒"]);
  // 端到端：甲方 12/11 那份病历的注意事项不再出现「正在服用的瘙痒」。
  const state = {
    patient: { sex: "女", age: 41 }, chiefComplaint: "确诊糖尿病3年",
    symptoms: { 现病史: "患者3年前确诊“糖尿病”，长期服用“格列美脲片”。现要求购买“格列美脲片”。", 既往史: "糖尿病3年" },
    conversation: [
      { role: "assistant", content: "既往服用格列美脲片期间是否出现过皮疹、瘙痒等过敏表现？" },
      { role: "user", content: "既往服用格列美脲片期间从未出现皮疹、瘙痒等过敏表现" },
    ],
  };
  const meds = precautions.requiredPrecautionsForCase(state).filter((item) => item.kind === "current_medications").flatMap((item) => item.names);
  assert.ok(meds.length > 0 && meds.every((name) => /格列美脲/u.test(name)), `在用药应只有格列美脲片: ${JSON.stringify(meds)}`);
  console.log(`  P5 verified ${total} drug × phrasing combinations + controls + customer record`);
});

if (failed > 0) {
  console.error(`\nFAILED: ${failed}/${count} checks failed`);
  process.exit(1);
}
console.log(`\nPASS: all ${count} checks passed`);
