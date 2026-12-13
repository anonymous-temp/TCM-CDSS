// 仅供离线闸门回放的内存打包。保留原代码分支，由容器运行时选管线。
import ts from "typescript";
export default function transpile(source) {
  if (this.resourcePath.endsWith("/DiagnosisClient.tsx")) {
    // 直接取医生页生成 HIS 快照的函数。禁止将 React 或其余页面依赖带进离线脚本。
    const names = new Set(["normalizePresentHistoryText","normalizeBloodPressureInput","normalizeVitalValueUnit",
      "buildVitalsLine","buildHisRecordText","compactHisFields","buildHisRecordSnapshot"]);
    const parsed = ts.createSourceFile(this.resourcePath,source,ts.ScriptTarget.ES2022,true,ts.ScriptKind.TSX);
    const functions = parsed.statements.filter(s=>ts.isFunctionDeclaration(s) && names.has(s.name?.text));
    if (functions.length!==names.size) throw new Error("HIS snapshot builder changed");
    source = functions.map(s=>s.getText(parsed)).join("\n")+"\nexport { buildHisRecordSnapshot };";
  }
  return ts.transpileModule(source, {
    fileName: this.resourcePath,
    reportDiagnostics:true,
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,esModuleInterop:true},
  }).outputText;
}
