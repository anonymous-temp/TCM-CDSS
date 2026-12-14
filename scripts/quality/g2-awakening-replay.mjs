// 仅在正式机数据目录内、断网的临时容器中运行。输出按原顺序留在受限目录，禁止回传逐行结果。
// 在待测代码树根目录用 node --input-type=module -e 执行脚本文本。标准输入传历史请求，基线与候选分别加载各自安全层。
import { createJiti } from "jiti";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
const sha = s => createHash("sha256").update(s).digest("hex");
const check = ok => { if (!ok) throw new Error("awakening replay rejected"); };
const inputs = [
  ["d100-customer-shape",100],["e1026",11],["e1105",17],["e1029",34],
  ["real-official-20261208-12",164],["set-eval",90],["c10",10],
];
console.log = console.info = console.debug = console.error;
const root = process.cwd();
const mode = process.env.CDSS_PIPELINE;
check(["v1","v2"].includes(mode));
const jiti = createJiti(import.meta.url, { fsCache: false, tryNative: false,
  alias: { "@": root + "/src", "server-only": "/dev/null" } });
const lib = name => jiti.import(root + "/src/lib/" + name + ".ts");
const { normalizeCaseStateInput } = await lib(mode === "v2" ? "reasoning-terminology.server" : "diagnosis-types");
const { withSafetyGate, derivePrescriptionPermission, clinicalGroundingText } = await lib("diagnosis-safety");
function take(input) {
  const state = normalizeCaseStateInput(input);
  check(state && clinicalGroundingText(state)?.trim());
  const prepared = withSafetyGate(state);
  const gate = prepared.safetyGate;
  const permission = derivePrescriptionPermission(prepared);
  check(["ready","needs_information","red_flag"].includes(gate.status) &&
    ["blocked","non_dose_only","limited_dose","full_dose"].includes(permission.candidateMode) &&
    ["eligible_after_doctor_confirmation","blocked"].includes(permission.formalAdoption));
  const review = gate.missingItems.some(t => t.includes("唤醒反应尚不明确"));
  check(!review || (permission.formalAdoption === "blocked" && !gate.allowDosePrescription &&
    ["blocked","non_dose_only"].includes(permission.candidateMode)));
  return {status:gate.status, count:gate.redFlags.length, red:sha(JSON.stringify([...gate.redFlags].sort())),
    review, mode:permission.candidateMode, adoption:permission.formalAdoption, allow:gate.allowDosePrescription};
}
const fixed = [], files = [];
for (const [name, size] of inputs) {
  const data = readFileSync("/inputs/" + name + ".json");
  files.push(sha(data) + "  inputs/" + name + ".json\n");
  const entries = JSON.parse(data);
  check(entries.length === size && new Set(entries.map(e => e.key)).size === size);
  fixed.push(...entries.map(e => e.caseState));
}
check(sha(files.join("")) === "3d42bdcdb1a9fb95733adf9e839fb5dbc59251177e47d26a9a9aba164d9cbffc");
const data = readFileSync(0);
check(sha(data) === "498ef6cd58b805325e1881c8e217be52d63ce4ac1863b78b1cf13fa095a29ab7");
const history = JSON.parse(data);
check(fixed.length === 426 && history.length === 648);
const sample = presentHistory => take({ id:"probe", patient:{age:5,sex:"男"}, chiefComplaint:"孩子烧了两天",
  symptoms:{presentHistory,tcmDetail:""}, conversation:[] });
const controls = ["家长说今天叫不太醒，腿上有出血点，按了不退","家长说今天叫不醒，腿上有出血点，按了不退",
  "患者父亲今天叫不醒。","否认叫不太醒。","母亲说孩子现在呼之不应。"].map(sample);
const result = { pipeline:mode, controls, fixed:fixed.map(take), history:history.map(row => take(row.input)) };
process.stdout.write(JSON.stringify(result));
