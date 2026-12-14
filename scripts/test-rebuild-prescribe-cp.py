# 重做阶段三开方测试的源码反证：逐条把一处修复改回去，scripts/test-rebuild-prescribe.mjs 必须失败；跑完逐字节复原。
# 每次运行使用独立源码副本。即使进程被中止，也不会改变项目文件。
import subprocess, sys, os, tempfile
temp = tempfile.TemporaryDirectory(prefix="cdss-mutation-")
ROOT = temp.name
subprocess.run(["node", "scripts/lib/rebuild-test-copy.mjs", ROOT], check=True)
subprocess.run(["node", "scripts/test-rebuild-prescribe.mjs"], cwd=ROOT, check=True, capture_output=True)
M=[
 ('M14 教材编号遗漏程度限制','src/lib/m04-v2-policy.ts','全部表现、程度和时序','全部表现和时序'),
 ('M15 借用分散症状','src/lib/m04-v2-policy.ts','不得借用另一处表现','可以借用另一处表现'),
 ('M1 v2 删药改用整段审阅','src/lib/m04-paired-removal.ts','if (pipelineMode() === "v2") return formulaAnalysisWithoutRemovedHerbs(analysis, removedHerbs, retainedHerbs);','if (pipelineMode() === "v2") return formulaAnalysisAfterHerbRemoval(analysis, retainedHerbs);'),
 ('M2 编译期不成对同步','src/lib/m04-paired-removal.ts','  if (removed.length === 0) return analysis;\n  return formulaAnalysisWithoutRemovedHerbs(analysis, removed, afterHerbs);','  return analysis;'),
 ('M3 成对同步不认去某药','src/lib/formula-analysis-review.ts','    return !foreignMentionExempt(analysis, mentions, mention);\n  });\n  if (foreign.length === 0) return analysis;','    return true;\n  });\n  if (foreign.length === 0) return analysis;'),
 ('M4 扫描不查角色','src/lib/m04-v2-consistency.ts','      if (declared && herb.role && declared !== herb.role) {','      if (false) {'),
 ('M5 扫描不查滋补矛盾','src/lib/m04-v2-consistency.ts','precautionSource.rules.map((rule)', 'precautionSource.rules.filter((r) => r.id !== "tonic").map((rule)'),
 ('M6 重写不复核安全合同','src/lib/m04-v2-revision.server.ts','  if (safetyIssueOf(next)) return undefined;','  void safetyIssueOf;'),
 ('M7 v1 也发重写请求','src/lib/m04-v2-policy.ts','  return pipelineMode(env) === "v2" && env.CDSS_M04_V2_REVISION?.trim().toLowerCase() !== "off";','  return env.CDSS_M04_V2_REVISION?.trim().toLowerCase() !== "off";'),
 ('M8 预算连0级段也裁','src/lib/m04-prompt-v2.ts','  for (const priority of [3, 2, 1] as const) {','  for (const priority of [3, 2, 1, 0] as const) {'),
 ('M9 中成药不按规划器筛','src/lib/m04-prompt-v2.ts','    .filter((line) => [...ids].some((id) => line.includes(`[${id}]`)));','    .filter((line) => /\\[(?:LOCAL|EVID)-INST-/u.test(line));'),
 ('M10 孕期措辞不照药典','src/lib/candidate-boundary-text.ts','  if (!label) return rule;\n','  if (!label || label) return rule;\n'),
 ('M11 方名不绑定','src/lib/tcm-formula-provenance.ts','      name: rewriteIdentity ? verifiedName : boundName,','      name: rewriteIdentity ? verifiedName : candidate.name,'),
 ('M12 保留表漏同源合并','src/lib/pipeline-keep-prescribe.ts','  [\n    "ms.consolidateHerbs",','  [\n    "mc.dietPlan",'),
 ('M13 经典证据行不裁','src/lib/m04-prompt-v2.ts','  const kept = lines.filter((line) => !/^\\s*-\\s*(?:经典证据|受控组成逻辑)\\s/u.test(line));','  const kept = lines;'),
]
only = sys.argv[1:]
res=[]
for name,f,old,new in M:
    if only and not any(name.startswith(o) for o in only): continue
    p=os.path.join(ROOT,f)
    orig=open(p,'rb').read()
    s=orig.decode('utf8')
    if s.count(old)!=1:
        res.append((name,'MUTATION-NOT-APPLIED',s.count(old))); continue
    try:
        open(p,'w',encoding='utf8').write(s.replace(old,new))
        r=subprocess.run(['node','--max-old-space-size=3072','scripts/test-rebuild-prescribe.mjs'],cwd=ROOT,capture_output=True,text=True,timeout=600)
        oks=[l for l in r.stdout.splitlines() if l.startswith('ok - ')]
        res.append((name,'CAUGHT' if r.returncode == 1 and 'AssertionError' in r.stderr else 'MISSED',f'{len(oks)} sections ok before failure'))
    finally:
        open(p,'wb').write(orig)
    assert open(p,'rb').read()==orig
for r in res: print(*r)
if not res or any(r[1] != 'CAUGHT' for r in res):
    sys.exit(1)
