// 只在原留存环境检查历史交付。标准输出限定为固定计数，不输出输入、命中内容或标识。
import { readFileSync } from "node:fs";
import { surfaceAudit, surfaceCounts, addSurface } from "./g6-surface.mjs";
import { matchesPopulationScope } from "@/lib/clinical-vocabulary-population";
import { clinicalClausePolarity, clinicalAssertionSubjectAt, clinicalEventTemporalScopeAt } from "@/lib/clinical-polarity";

const {examine}=surfaceAudit({matchesPopulationScope,clinicalClausePolarity,clinicalAssertionSubjectAt,clinicalEventTemporalScopeAt});
try {
  const rows=JSON.parse(readFileSync(0,"utf8"));
  if (!Array.isArray(rows) || !rows.length) throw Error();
  const results=surfaceCounts();
  for (const row of rows) {
    if (!row?.input || !row?.diagnose) throw Error();
    addSurface(results,examine(row));
  }
  process.stdout.write(JSON.stringify(results));
} catch {
  process.stderr.write("Incomplete delivery replay\n");
  process.exitCode=2;
}
