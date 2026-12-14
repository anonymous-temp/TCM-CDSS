/**
 * 重做 G7（2026-12-13）：v2 辨证阶段「按字段修订」的纯函数（src/lib/m03-v2-revision.ts）。
 *
 * 只引一个不带服务端依赖的模块，几百毫秒跑完；test-rebuild-diagnose.mjs 末尾也会跑这一份（闸门经它覆盖）。
 * 每条断言带反证：同一检查在放宽了的写法上必须得出相反结论。
 *   1. 并回：只读可改字段，修订稿里其余内容不进交付稿；类型不同、数组长度不同的不取；上一稿不被改动。
 *   2. 逐叶比对与「改动是否在可改字段之内」。
 *   3. 采用条件：有改动、改动都在可改字段内、schema 无新增违规、阻断性问题变少且无新种类。
 *   4. 属性：任意修订稿并回后，非目标字段与上一稿逐叶相同（随机修订稿 2,000 份）。
 *   5. 修订请求：只带病历、上一稿、问题与可改字段；下发 schema 违规里哪些可以先按字段修订。
 *   6. 两半开跑前的排程（src/lib/m03-pre-model-schedule.ts）：v2 下证候重排、流派条目在各自输入到齐时就发，
 *      不等经方方证；v1 仍是两批；两种排程结果相同、每项只调一次、失败不留未处理的拒绝。
 * 运行：node scripts/test-rebuild-m03-scoped-revision.mjs
 */
import assert from "node:assert/strict";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const revision = await jiti.import("../src/lib/m03-v2-revision.ts");
const schedule = await jiti.import("../src/lib/m03-pre-model-schedule.ts");

let checks = 0;
const check = (name, fn) => { fn(); checks += 1; console.log(`  ✓ ${name}`); };

const draft = () => ({
  pathogenesis: {
    locationDifferentiation: { items: ["脾"], details: [{ location: "脾", basis: "食少倦怠" }], resolution: "resolved" },
    natureDifferentiation: { items: ["气虚"], rootDeficiency: ["气虚"], branchExcess: [], basis: "大便溏薄", resolution: "resolved" },
    chain: [
      { patientFact: "食少倦怠", syndromeEvidence: "食少倦怠", pathogenesis: "脾胃虚弱，运化无力", therapyDirection: "健脾益气" },
      { patientFact: "大便溏薄", syndromeEvidence: "大便溏薄", pathogenesis: "脾虚失运，湿浊下注", therapyDirection: "化湿止泻" },
    ],
    uncertainties: [],
  },
  overview: {
    tcmDiseaseName: "泄泻", primarySyndrome: "脾胃虚弱证倾向", primarySyndromeBasis: ["食少倦怠", "大便溏薄"],
    tcmDiseaseRationale: "以大便溏薄两周为主，属泄泻。",
    tcmDiagnosticRationale: "食少倦怠、大便溏薄，畏寒肢冷，故属脾胃虚弱证倾向。",
    tcmDiseaseDifferentials: [{ diseaseName: "痢疾", reason: "同见便次异常", distinguishingPoints: "未诉里急后重" }],
    tcmDifferentials: [],
    secondarySyndromes: [],
    overallPathogenesis: "脾胃虚弱，运化失司。",
    recommendedFormulaDirection: "参苓白术散加减",
  },
  therapy: { overallPrinciple: "治病求本", overallMethod: "健脾益气，宁心安神" },
  lineageAdaptation: null,
});

console.log("1. merge");
check("1.1 只取可改字段；修订稿借机改了病名、选方、治法，这些不进交付稿（反证：把它们列进可改字段就会被取）", () => {
  const original = draft();
  const snapshot = JSON.stringify(original);
  const patch = {
    overview: { tcmDiseaseName: "痢疾", primarySyndrome: "大肠湿热证", recommendedFormulaDirection: "葛根芩连汤加减" },
    therapy: { overallPrinciple: "虚则补之", overallMethod: "清热化湿" },
  };
  const { merged, applied } = revision.mergeScopedPatch(original, patch, ["therapy.overallPrinciple"]);
  assert.deepEqual(applied, ["therapy.overallPrinciple"]);
  assert.equal(merged.therapy.overallPrinciple, "虚则补之");
  assert.equal(merged.therapy.overallMethod, "健脾益气，宁心安神");
  assert.equal(merged.overview.tcmDiseaseName, "泄泻");
  assert.equal(merged.overview.primarySyndrome, "脾胃虚弱证倾向");
  assert.equal(merged.overview.recommendedFormulaDirection, "参苓白术散加减");
  assert.equal(JSON.stringify(original), snapshot, "上一稿不被改动");
  assert.deepEqual(revision.changedLeafPaths(original, merged), ["therapy.overallPrinciple"]);
  const wide = revision.mergeScopedPatch(original, patch, ["therapy.overallPrinciple", "overview.tcmDiseaseName"]);
  assert.equal(wide.merged.overview.tcmDiseaseName, "痢疾");
});
check("1.2 数组逐项字段（chain[].patientFact）：等长同序才取，只取被点名的键；长度不同整条不取", () => {
  const original = draft();
  const patch = { pathogenesis: { chain: [
    { patientFact: "食少倦怠两周", pathogenesis: "借机改了病机", therapyDirection: "清热" },
    { patientFact: "大便溏薄" },
  ] } };
  const { merged, applied } = revision.mergeScopedPatch(original, patch, ["pathogenesis.chain[].patientFact"]);
  assert.deepEqual(applied, ["pathogenesis.chain[].patientFact"]);
  assert.equal(merged.pathogenesis.chain[0].patientFact, "食少倦怠两周");
  assert.equal(merged.pathogenesis.chain[0].pathogenesis, "脾胃虚弱，运化无力");
  assert.equal(merged.pathogenesis.chain[0].therapyDirection, "健脾益气");
  assert.deepEqual(revision.changedLeafPaths(original, merged), ["pathogenesis.chain[0].patientFact"]);
  const shorter = revision.mergeScopedPatch(original, { pathogenesis: { chain: [{ patientFact: "只写了一个节点" }] } }, ["pathogenesis.chain[].patientFact"]);
  assert.deepEqual(shorter.applied, []);
  assert.deepEqual(revision.changedLeafPaths(original, shorter.merged), []);
});
check("1.3 整体替换的数组（鉴别栏）与下标字段（candidates[0].name）", () => {
  const original = draft();
  const diffs = [{ diseaseName: "痢疾", reason: "同见便次异常", distinguishingPoints: "未诉里急后重" }, { diseaseName: "霍乱", reason: "同见泄泻", distinguishingPoints: "未诉吐泻交作" }];
  const { merged } = revision.mergeScopedPatch(original, { overview: { tcmDiseaseDifferentials: diffs } }, ["overview.tcmDiseaseDifferentials"]);
  assert.deepEqual(merged.overview.tcmDiseaseDifferentials, diffs);
  const western = { westernDiagnosis: { primary: { name: "慢性失眠障碍待查", clinicalRationale: "依据" }, candidates: [{ name: "慢性失眠障碍待查", likelihood: "高" }, { name: "焦虑状态", likelihood: "低" }] } };
  const renamed = revision.mergeScopedPatch(western,
    { westernDiagnosis: { primary: { name: "慢性失眠待查", clinicalRationale: "借机改依据" }, candidates: [{ name: "慢性失眠待查", likelihood: "低" }] } },
    ["westernDiagnosis.primary.name", "westernDiagnosis.candidates[0].name"]);
  assert.deepEqual(renamed.applied, ["westernDiagnosis.primary.name", "westernDiagnosis.candidates[0].name"]);
  assert.equal(renamed.merged.westernDiagnosis.candidates[0].name, "慢性失眠待查");
  assert.equal(renamed.merged.westernDiagnosis.candidates[0].likelihood, "高");
  assert.equal(renamed.merged.westernDiagnosis.candidates.length, 2);
  assert.equal(renamed.merged.westernDiagnosis.primary.clinicalRationale, "依据");
});
check("1.4 类型不同的不取（字符串栏写成对象、数组栏写成字符串）；修订稿不是对象时什么都不取", () => {
  const original = draft();
  const wrong = revision.mergeScopedPatch(original, { therapy: { overallPrinciple: { value: "虚则补之" } }, overview: { tcmDifferentials: "肾阳虚衰证" } },
    ["therapy.overallPrinciple", "overview.tcmDifferentials"]);
  assert.deepEqual(wrong.applied, []);
  for (const patch of [null, "虚则补之", [], 3]) assert.deepEqual(revision.mergeScopedPatch(original, patch, ["therapy.overallPrinciple"]).applied, []);
  assert.deepEqual(revision.mergeScopedPatch(original, { therapy: {} }, ["therapy.overallPrinciple"]).applied, []);
});

console.log("2. changed paths and targets");
check("2.1 改动是否在可改字段之内：整体字段含其下元素；逐项字段只认被点名的键；数组长度变了不算逐项字段的改动", () => {
  const within = revision.pathWithinTargets;
  assert.ok(within("therapy.overallPrinciple", ["therapy.overallPrinciple"]));
  assert.ok(within("overview.tcmDiseaseDifferentials[1].reason", ["overview.tcmDiseaseDifferentials"]));
  assert.ok(within("overview.tcmDiseaseDifferentials", ["overview.tcmDiseaseDifferentials"]));
  assert.ok(within("pathogenesis.chain[0].patientFact", ["pathogenesis.chain[].patientFact"]));
  assert.ok(within("westernDiagnosis.candidates[0].name", ["westernDiagnosis.candidates[0].name"]));
  for (const [path, targets] of [
    ["therapy.overallMethod", ["therapy.overallPrinciple"]],
    ["overview.tcmDiseaseName", ["overview.tcmDiseaseDifferentials", "overview.tcmDiseaseRationale"]],
    ["pathogenesis.chain[0].pathogenesis", ["pathogenesis.chain[].patientFact"]],
    ["pathogenesis.chain", ["pathogenesis.chain[].patientFact"]],
    ["westernDiagnosis.candidates[1].name", ["westernDiagnosis.candidates[0].name"]],
    ["westernDiagnosis.candidates[0].likelihood", ["westernDiagnosis.candidates[0].name"]],
    ["overview", ["overview.primarySyndrome"]],
    ["therapy.overallPrincipleX", ["therapy.overallPrinciple"]],
    ["pathogenesis.chain[0].patientFact", ["pathogenesis.chain.patientFact"]],
    ["pathogenesis.chain.patientFact", ["pathogenesis.chain[].patientFact"]],
  ]) assert.ok(!within(path, targets), `${path} 不应算在 ${targets.join(",")} 之内`);
});
check("2.2 逐叶比对：键增删、数组长度、标量改动各报一条", () => {
  const before = { a: { b: 1, c: [1, 2] }, d: "x" };
  assert.deepEqual(revision.changedLeafPaths(before, { a: { b: 1, c: [1, 2] }, d: "x" }), []);
  assert.deepEqual(revision.changedLeafPaths(before, { a: { b: 2, c: [1, 3] }, d: "x", e: null }).sort(), ["a.b", "a.c[1]", "e"]);
  assert.deepEqual(revision.changedLeafPaths(before, { a: { b: 1, c: [1] }, d: "x" }), ["a.c"]);
});

console.log("3. verdict");
const verdict = (patch) => revision.scopedRevisionVerdict({
  changed: ["therapy.overallPrinciple"], targets: ["therapy.overallPrinciple"],
  violationsBefore: ["/therapy/overallPrinciple:enum"], violationsAfter: [],
  blockingBefore: ["principle_outside_closed_set", "method_filler"], blockingAfter: ["method_filler"], ...patch,
});
check("3.1 都满足才采用", () => assert.deepEqual(verdict({}), { accepted: true, reason: "ok" }));
check("3.2 反证：没有改动、改动落在可改字段之外、schema 新增违规、问题没变少、出现新种类，各自不采用", () => {
  assert.equal(verdict({ changed: [] }).reason, "unchanged");
  assert.equal(verdict({ changed: ["therapy.overallPrinciple", "overview.tcmDiseaseName"] }).reason, "outside_targets");
  assert.equal(verdict({ violationsAfter: ["/overview/tcmDifferentials:minItems"] }).reason, "new_schema_violation");
  assert.equal(verdict({ violationsAfter: ["/therapy/overallPrinciple:enum"] }).accepted, true, "上一稿已有的违规不算新增");
  assert.equal(verdict({ blockingAfter: ["principle_outside_closed_set", "method_filler"] }).reason, "findings_not_fewer");
  assert.equal(verdict({ blockingAfter: ["unrecorded_sign_claim"] }).reason, "new_finding_kind");
  assert.equal(revision.blockingFindingsImproved(["a", "b", "c"], ["a", "a"]), "new_finding_kind");
  assert.equal(revision.blockingFindingsImproved(["a"], []), "ok");
});

console.log("4. property: non-target fields never change");
check("4.1 随机修订稿 2,000 份：并回后的每一处改动都在可改字段之内（反证：把可改字段换成别的字段后，同样的改动判为越界）", () => {
  let seed = 20261213;
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pick = (items) => items[Math.floor(random() * items.length)];
  const ALL_TARGETS = [
    "therapy.overallPrinciple", "therapy.overallMethod", "overview.primarySyndrome", "overview.tcmDiagnosticRationale",
    "overview.tcmDiseaseDifferentials", "overview.tcmDifferentials", "overview.primarySyndromeBasis", "overview.overallPathogenesis",
    "pathogenesis.chain[].patientFact", "pathogenesis.chain[].syndromeEvidence", "pathogenesis.uncertainties",
    "pathogenesis.natureDifferentiation.basis", "pathogenesis.locationDifferentiation.details[].basis",
  ];
  const mutate = (value, depth = 0) => {
    if (Array.isArray(value)) {
      const roll = random();
      if (roll < 0.15) return value.slice(0, -1);
      if (roll < 0.3) return [...value, pick(["新增项", { diseaseName: "霍乱" }, 7])];
      return value.map((item) => mutate(item, depth + 1));
    }
    if (value && typeof value === "object") {
      const out = {};
      for (const [key, inner] of Object.entries(value)) {
        if (random() < 0.1) continue;
        out[key] = mutate(inner, depth + 1);
      }
      if (random() < 0.1) out[`extra${depth}`] = "多写的键";
      return out;
    }
    const roll = random();
    if (roll < 0.5) return value;
    if (roll < 0.6) return null;
    if (roll < 0.7) return { wrong: "类型" };
    return `${String(value)}改`;
  };
  let changedTotal = 0;
  let outsideWhenTargetsSwapped = 0;
  for (let run = 0; run < 2000; run += 1) {
    const original = draft();
    const snapshot = JSON.stringify(original);
    const targets = ALL_TARGETS.filter(() => random() < 0.3);
    const patch = mutate(structuredClone(original));
    const { merged } = revision.mergeScopedPatch(original, patch, targets);
    assert.equal(JSON.stringify(original), snapshot);
    const changed = revision.changedLeafPaths(original, merged);
    changedTotal += changed.length;
    for (const path of changed) assert.ok(revision.pathWithinTargets(path, targets), `run ${run}: ${path} 越出 ${targets.join(",")}`);
    const others = ALL_TARGETS.filter((target) => !targets.includes(target));
    if (changed.some((path) => !revision.pathWithinTargets(path, others))) outsideWhenTargetsSwapped += 1;
  }
  assert.ok(changedTotal > 1000, `有效改动太少（${changedTotal}），属性没有真正被检验`);
  assert.ok(outsideWhenTargetsSwapped > 500, `反证没成立（${outsideWhenTargetsSwapped}）`);
});

check("4.2 重新举证只认被点名的文字字段，拒绝错行、越权、空字段和双份答案", () => {
  const rows = Array.from({length:4}, (_,i)=>({name:"对象"+i,reason:"原句"+i}));
  const base = {westernDiagnosis:{differentials:rows}};
  const path = i => `westernDiagnosis.differentials[${i}].reason`;
  const targets = [path(1),path(3)];
  const merge = (byPath, other={})=>revision.mergeScopedPatch(base,{byPath,...other},targets);
  const ok = merge({[path(3)]:"丙",[path(1)]:"甲"});
  assert.deepEqual(revision.mergeScopedPatch(base,{[path(1)]:"甲",[path(3)]:"丙"},targets),ok);
  assert.deepEqual(merge({[path(1)]:"甲"},{[path(1)]:"乙"}).applied,[]);
  assert.deepEqual(revision.mergeScopedPatch(base,{[path(1)]:"甲",[path(0)]:"乙"},targets).applied,[]);
  assert.deepEqual(revision.mergeScopedPatch(base,{[path(1)]:"甲",...base},targets).applied,[]);
  assert.deepEqual(ok.applied,targets);
  assert.deepEqual(ok.merged.westernDiagnosis.differentials.map(x=>x.reason),["原句0","甲","原句2","丙"]);
  assert.deepEqual(merge({[path(3)]:"丙"}).applied,[path(3)]);
  for (const bad of [null, [], 4, {[path(0)]:"错行"}, {"westernDiagnosis.differentials[1].name":"越权"},
    {[path(1)]:"甲",[path(2)]:"乙"}, {[path(1)]:false}, {[path(1)]:"…"}, {[path(1)]:""},
    JSON.parse('{"__proto__":"越权"}')]) assert.deepEqual(merge(bad),{merged:base,applied:[]});
  assert.deepEqual(merge({[path(1)]:"甲"},base).applied,[]);
  assert.deepEqual(revision.mergeScopedPatch(base,{byPath:{[path(5)]:"越界"}},[path(5)]).applied,[]);
  const whole = ["westernDiagnosis.differentials",path(1)];
  assert.deepEqual(revision.mergeScopedPatch(base,{byPath:{[path(1)]:"甲"}},whole).applied,[]);
  const mixed = revision.buildScopedRevisionMessages({draft:base,recordText:"",targets:whole,problems:[],groundingTargets:[path(1)]});
  assert.ok(!mixed.user.includes("【重新举证的字段】") && !mixed.user.includes("原句1"));
  assert.equal(rows[1].reason,"原句1");
});

check("4.2b 改病名鉴别整栏时，旧行举证只留一个答题位置，另一栏仍精确到行", () => {
  const group = "overview.tcmDiseaseDifferentials";
  const child = group + "[1].distinguishingPoints";
  const single = "overview.tcmDifferentials[1].distinguishingPoints";
  const rows = [{distinguishingPoints:"原稿一"},{distinguishingPoints:"冲突依据"}];
  const draft = {overview:{tcmDiseaseDifferentials:rows,tcmDifferentials:structuredClone(rows)}};
  const corrected = [{distinguishingPoints:"原稿一"},{distinguishingPoints:"病历记载甲"}];
  for (const targets of [[child,single,group],[group,single,child]]) {
    const {user} = revision.buildScopedRevisionMessages({draft,recordText:"甲、乙",targets,
      problems:[child+"、"+single+"需要复核"],groundingTargets:[child,single]});
    assert.ok(!user.includes(child) && !user.includes("冲突依据"));
    assert.ok(user.includes("- "+group) && user.includes("第 2 行的 distinguishingPoints"));
    assert.ok(user.includes(JSON.stringify({[single]:""})));
    for (const answer of [{[group]:corrected},{overview:{tcmDiseaseDifferentials:corrected}}]) {
      const patch = {...answer,[single]:"病历记载乙"};
      const result = revision.mergeScopedPatch(draft, patch, targets);
      assert.deepEqual(result.applied,targets.filter(t=>t!==child));
      assert.equal(result.merged.overview.tcmDiseaseDifferentials[1].distinguishingPoints,"病历记载甲");
      assert.equal(result.merged.overview.tcmDifferentials[1].distinguishingPoints,"病历记载乙");
      assert.deepEqual(revision.mergeScopedPatch(draft, patch, result.applied),result);
      assert.deepEqual(revision.mergeScopedPatch(draft, {...patch,[child]:"第二份说法"},targets),{merged:draft,applied:[]});
    }
  }
});

check("4.3 同一次按字段修订含鉴别、病机和待查数组，拒收未经授权或类型错误的整组", () => {
  const base = {overview:{tcmDifferentials:[{reason:"甲"},{reason:"乙"}], overallPathogenesis:"原病机", tcmDiseaseName:"原病名"},
    pathogenesis:{uncertainties:[{item:"既有"}]}};
  const fix = {"overview.tcmDifferentials[1].reason":"本例便溏","overview.overallPathogenesis":"修订病机",
    "pathogenesis.uncertainties":[{item:"待查"}]};
  const targets = Object.keys(fix);
  const updated = revision.mergeScopedPatch(base,fix,targets);
  assert.deepEqual(updated.applied,targets);
  assert.deepEqual(updated.merged.overview,{tcmDifferentials:[{reason:"甲"},{reason:"本例便溏"}],
    overallPathogenesis:"修订病机",tcmDiseaseName:"原病名"});
  assert.deepEqual(updated.merged.pathogenesis.uncertainties,fix["pathogenesis.uncertainties"]);
  const reject = (reply, authorized=targets)=>assert.deepEqual(revision.mergeScopedPatch(base,reply,authorized),{merged:base,applied:[]});
  reject(fix,targets.slice(0,-1));
  reject({...fix,"overview.tcmDiseaseName":"旁改"});
  reject({...fix,"pathogenesis.uncertainties":"非数组"});
  reject({...fix,"overview.overallPathogenesis":[]});
  reject({byPath:fix});
  for (const field of ["overview.__proto__.x","overview.constructor.name","pathogenesis.chain[].patientFact"]) {
    reject({...fix,[field]:"旁改"},[...targets,field]);
  }
});

check("4.4 病机节点按原行号和完整字段标签作答，和嵌套数组同一归属，歧义或越权整份拒收", () => {
  const row = "overview.tcmDifferentials[1].distinguishingPoints";
  const base = {
    overview: { primarySyndrome:"原证", primarySyndromeBasis:["原依据"], tcmDiagnosticRationale:"原辨证",
      tcmDifferentials:[{distinguishingPoints:"原一"},{distinguishingPoints:"原二"}] },
    pathogenesis: { chain: [
      {patientFact:"原事实甲",syndromeEvidence:"原引文甲",mechanism:"甲"},
      {patientFact:"原事实乙",syndromeEvidence:"原引文乙",mechanism:"乙"},
    ] },
  };
  const original = structuredClone(base);
  const head = {[row]:"鉴别原据", "overview.primarySyndromeBasis":["事实甲","事实乙"],
    "overview.tcmDiagnosticRationale":"新辨证"};
  const columns = ["patientFact","syndromeEvidence"];
  const targets = [...Object.keys(head), ...columns.map(name => "pathogenesis.chain[]."+name)];
  const chain = ["甲","乙"].map(id=>({patientFact:"事实"+id,syndromeEvidence:"引文"+id}));
  const cells = chain.flatMap((node,i)=>columns.map(col=>[`pathogenesis.chain[${i}].${col}`,node[col]]));
  const flat = {...head,...Object.fromEntries(cells.slice().reverse())};
  const before = revision.mergeScopedPatch(base,{...head,pathogenesis:{chain}},targets);
  const result = revision.mergeScopedPatch(base,flat,targets);
  assert.deepEqual(result,before);
  assert.deepEqual(result.applied,targets);
  assert.deepEqual(result.merged.pathogenesis.chain,chain.map((node,i)=>({...base.pathogenesis.chain[i],...node})));
  assert.deepEqual(revision.mergeScopedPatch(base,flat,result.applied),result);
  assert.ok(revision.changedLeafPaths(base,result.merged).every(p=>revision.pathWithinTargets(p,targets)));
  const reject = (value,allowed=targets,input=base) => assert.deepEqual(
    revision.mergeScopedPatch(input,value,allowed),{merged:input,applied:[]});
  for (const [key] of cells) {
    const missing = {...flat};delete missing[key]; reject(missing);
    for (const invalid of ["","  ",false,{},null,[]]) reject({...flat,[key]:invalid});
  }
  for (const key of ["[2].patientFact","[01].patientFact","[-1].patientFact","[].patientFact","[0].mechanism",
    "[0].constructor","[0].__proto__.x","[1000000000].patientFact"]) reject({...flat,["pathogenesis.chain"+key]:"越界"});
  reject({...flat,pathogenesis:{chain}});
  reject({...flat,"pathogenesis.chain":chain},[...targets,"pathogenesis.chain"]);
  reject({...flat,"overview.primarySyndrome":"旁改"});
  reject({byPath:flat});
  reject(flat,targets.slice(0,-1));
  reject(flat,Object.keys(head));
  reject(flat,[...targets,"pathogenesis.chain[0].patientFact"]);
  reject(flat,targets,{...base,pathogenesis:{chain:[]}});
  reject(flat,targets,{...base,pathogenesis:{chain:[null,{}]}});
  const first = "pathogenesis.chain[0].patientFact";
  const addressed = revision.mergeScopedPatch(base,{[first]:"只改第一个"},[first]);
  assert.deepEqual(addressed.applied,[first]);
  assert.deepEqual(addressed.merged.pathogenesis.chain.map(node=>node.patientFact),["只改第一个","原事实乙"]);
  assert.deepEqual(base,original);
});

console.log("5. request and schema routing");
check("5.1 修订请求：系统提示固定；用户消息只有病历、上一稿、问题、可改字段与本次知识，不带半区整卷规范", () => {
  const messages = revision.buildScopedRevisionMessages({
    recordText: "主诉：食少便溏两周", draft: draft(), problems: ["治则不在术语表里"], minor: ["病位写明缺什么"],
    targets: ["therapy.overallPrinciple", "therapy.overallPrinciple"], knowledge: "【可用证名】\n- 脾胃虚弱证",
  });
  assert.equal(messages.system, revision.M03_V2_REVISION_SYSTEM);
  assert.ok(/json/iu.test(messages.system), "json_object 模式要求提示词里出现 json");
  for (const piece of ["【患者病历】\n主诉：食少便溏两周", `【上一稿】\n${JSON.stringify(draft())}`, "1. 治则不在术语表里", "- 病位写明缺什么", "【可用证名】"]) {
    assert.ok(messages.user.includes(piece), piece);
  }
  assert.equal(messages.user.split("- therapy.overallPrinciple").length - 1, 1, "可改字段去重");
  assert.ok(messages.user.length < JSON.stringify(draft()).length + 400, "除上一稿外只有几百字");
  for (const forbidden of ["【教材病证候选】", "【经典方检索】", "【知识包】"]) assert.ok(!messages.user.includes(forbidden) && !messages.system.includes(forbidden), forbidden);
});
check("5.2 下发 schema 违规：治则闭集、鉴别不足两项、主证依据形状可先按字段修订；其余（含整份解析失败）不可", () => {
  const ok = revision.m03V2SchemaViolationRevisable;
  for (const violation of [
    { path: "/therapy/overallPrinciple", keyword: "enum" },
    { path: "/overview/tcmDiseaseDifferentials", keyword: "minItems" },
    { path: "/overview/tcmDifferentials", keyword: "minItems" },
    { path: "/overview/primarySyndromeBasis/0", keyword: "type" },
  ]) assert.ok(ok(violation), `${violation.path}:${violation.keyword}`);
  for (const violation of [
    { path: "/", keyword: "json" },
    { path: "/", keyword: "stream_interrupted" },
    { path: "/overview", keyword: "required" },
    { path: "/overview/tcmDiseaseDifferentials/0/reason", keyword: "type" },
    { path: "/overview/tcmDiseaseDifferentials", keyword: "type" },
    { path: "/pathogenesis/chain", keyword: "minItems" },
    { path: "/overview/primarySyndromeBasisX", keyword: "type" },
  ]) assert.ok(!ok(violation), `${violation.path}:${violation.keyword}`);
});

console.log("6. pre-model schedule");
const deferred = () => { let resolve; let reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve, reject }; };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function runSchedule(eager) {
  const order = [];
  const tasks = { recall: deferred(), polarity: deferred(), textbook: deferred(), jingfang: deferred() };
  const start = (name) => () => { order.push(name); return tasks[name].promise; };
  const run = schedule.runM03PreModelTasks({
    formulaRecall: start("recall"), polarity: start("polarity"), textbookPick: start("textbook"), jingfangPick: start("jingfang"),
    rerank: async (negations) => { order.push(`rerank(${negations})`); return `reranked:${negations}`; },
    lineagePicks: async (hint, picks, negations) => { order.push(`lineage(${hint},${picks},${negations})`); return `lineage:${hint}`; },
    onFirstBatchSettled: () => order.push("first-batch"),
  }, eager);
  const started = [...order];
  tasks.polarity.resolve("neg"); await tick();
  const afterPolarity = [...order];
  tasks.recall.resolve("hint"); tasks.textbook.resolve("picks"); await tick();
  const afterThree = [...order];
  tasks.jingfang.resolve("jf");
  const result = await run;
  return { started, afterPolarity, afterThree, order, result };
}
const eagerRun = await runSchedule(true);
const batchedRun = await runSchedule(false);
check("6.1 v2 排程：证候重排在否定增补到齐时就发、流派条目在三项输入到齐时就发，都不等经方方证", () => {
  assert.deepEqual(eagerRun.started, ["recall", "polarity", "textbook", "jingfang"]);
  assert.ok(eagerRun.afterPolarity.includes("rerank(neg)"), "经方方证还没回来，证候重排已经发出");
  assert.ok(!eagerRun.afterPolarity.some((item) => item.startsWith("lineage(")), "流派条目的输入还没齐");
  assert.ok(eagerRun.afterThree.includes("lineage(hint,picks,neg)"), "经方方证还没回来，流派条目已经发出");
  assert.ok(!eagerRun.afterThree.includes("first-batch"));
});
check("6.2 反证：v1 排程两批次序不变——四项全部结束后才发证候重排与流派条目", () => {
  assert.deepEqual(batchedRun.started, ["recall", "polarity", "textbook", "jingfang"]);
  assert.deepEqual(batchedRun.afterThree, ["recall", "polarity", "textbook", "jingfang"]);
  assert.deepEqual(batchedRun.order, ["recall", "polarity", "textbook", "jingfang", "first-batch", "rerank(neg)", "lineage(hint,picks,neg)"]);
});
check("6.3 两种排程结果相同，每项只调一次", () => {
  const expected = { formulaRecallHint: "hint", assistedNegations: "neg", textbookDiseasePicks: "picks", jingfangPatternPicks: "jf",
    syndromeHypothesisRerank: "reranked:neg", lineageEntryPicks: "lineage:hint" };
  assert.deepEqual(eagerRun.result, expected);
  assert.deepEqual(batchedRun.result, expected);
  for (const run of [eagerRun, batchedRun]) {
    assert.equal(run.order.length, 7);
    assert.equal(new Set(run.order).size, 7);
  }
});
{
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  const failing = schedule.runM03PreModelTasks({
    formulaRecall: async () => "hint", polarity: async () => "neg", textbookPick: async () => "picks",
    jingfangPick: async () => { await tick(); throw new Error("jingfang failed"); },
    rerank: async () => { throw new Error("rerank failed"); },
    lineagePicks: async () => { throw new Error("lineage failed"); },
  }, true);
  let message = "";
  try { await failing; } catch (error) { message = error.message; }
  await tick(); await tick();
  process.off("unhandledRejection", onUnhandled);
  check("6.4 提前发出的两项先失败、前四项里也有失败时：整体按前四项的失败拒绝，不留未处理的拒绝", () => {
    assert.equal(message, "jingfang failed");
    assert.equal(unhandled.length, 0);
  });
}

console.log(`rebuild m03 scoped revision: ${checks} checks passed`);
