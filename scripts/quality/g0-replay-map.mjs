// 只能在存档主机断网进程内读受限记录。标准输入是按原顺序排列的 JSON 数组。
// 统计安全判断、交付投影和开方侧复核。没有模型生成、接口覆盖或删除许可。
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { executionMap } from "./g0-execution-map.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url)).replace(/\/$/, "");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const requireOk = test => { if (!test) throw Error("invalid replay"); };

export function checkedBatch(bytes, count, digest, mode) {
  requireOk(["projection","gate"].includes(mode) && sha(bytes) === digest);
  const rows = JSON.parse(bytes);
  requireOk(Number.isSafeInteger(count) && count > 0 && Array.isArray(rows) && rows.length === count);
  const distinct = new Set();
  for (const row of rows) {
    requireOk(row?.input && typeof row.input === "object" && !Array.isArray(row.input));
    if (mode === "projection") {
      for (const stage of ["diagnose","prescribe"]) {
        requireOk(row[stage]?.status === 200 && row[stage]?.structured?.stage === stage);
      }
    }
    distinct.add(sha(JSON.stringify(row.input)));
  }
  return {rows, distinctInputs:distinct.size};
}

export async function measureBatch(bytes, count, digest, mode) {
  const pipeline = process.env.CDSS_PIPELINE;
  requireOk(["v1","v2"].includes(pipeline));
  const { rows, distinctInputs } = checkedBatch(bytes,count,digest,mode);
  const groundings = new Set();
  const tally = { gate:0, diagnose:0, prescribe:0, rechecked:0 };
  const coverage = await executionMap(root, async () => {
    const jiti = createJiti(import.meta.url, { fsCache:false, sourceMaps:true, tryNative:false,
      alias: { "@":root+"/src", "server-only":"/dev/null" } });
    const lib = name => jiti.import(root + "/src/lib/" + name + ".ts");
    const { normalizeCaseStateInput } = await lib(pipeline === "v2" ? "reasoning-terminology.server" : "diagnosis-types");
    const { withSafetyGate, derivePrescriptionPermission, clinicalGroundingText } = await lib("diagnosis-safety");
    const proj = mode === "projection";
    const { projectDeliveredReasoning } = proj ? await lib("delivered-surface") : {};
    const { m03SafetyContractIssue } = proj ? await lib("diagnosis-stage-contract") : {};
    const { isSafetyRejection } = proj ? await lib("diagnosis-rejection-tiers") : {};
    return () => {
      for (const row of rows) {
        const state = normalizeCaseStateInput(row.input);
        requireOk(state && typeof state === "object");
        const caseState = withSafetyGate(state);
        const recordText = clinicalGroundingText(caseState);
        requireOk(recordText?.trim() && caseState.safetyGate?.status && derivePrescriptionPermission(caseState)?.formalAdoption);
        groundings.add(sha(recordText));
        tally.gate++;
        if (!proj) continue;
        const options = {caseState, safetyGate:caseState.safetyGate, recordText, patientSex:String(caseState.patient?.sex || "")};
        for (const stage of ["diagnose","prescribe"]) {
          const raw = structuredClone(row[stage].structured);
          if (stage === "prescribe") options.signedDiagnose = row.diagnose.structured;
          const projected = projectDeliveredReasoning(raw, structuredClone(options));
          requireOk(projected?.stage === stage);
          if (stage === "diagnose") {
            m03SafetyContractIssue(projected,recordText,isSafetyRejection);
            tally.rechecked++;
          }
          tally[stage]++;
        }
      }
    };
  });
  for (const file of ["diagnosis-safety", ...(mode === "projection" ? ["delivered-surface","diagnosis-stage-contract"] : [])]) {
    requireOk(coverage.files.find(f => f.file === "src/lib/" + file + ".ts")?.coverage?.observed?.length > 0);
  }
  requireOk(tally.gate === count && (mode === "gate" ||
    [tally.diagnose,tally.rechecked,tally.prescribe].every(n => n === count)));
  return {mode, pipeline, digest, distinctInputs, distinctGroundings:groundings.size,
    tally, completeRouteReplay:false, deletionAuthorized:false, ...coverage};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const [mode,count,digest] = process.argv.slice(2);
    requireOk(process.argv.length === 5 && /^[1-9][0-9]*$/.test(count) && /^[a-f0-9]{64}$/.test(digest));
    // 单独进程的 stdout 只允许一个报告。安全层的遥测进入同一受限目录的 stderr。
    console.log = console.info = console.debug = console.error;
    const report = await measureBatch(readFileSync(0),Number(count),digest,mode);
    process.stdout.write(JSON.stringify(report) + "\n");
  } catch {
    process.stderr.write("Execution map incomplete\n");
    process.exitCode = 2;
  }
}
