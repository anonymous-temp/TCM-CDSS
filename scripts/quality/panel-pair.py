#!/usr/bin/env python3
"""成对盲评材料（重做，2026-12-12）：同一病例两臂输出按甲/乙随机排列写成一份 Markdown，密钥另存。

用法：python3 panel-pair.py <armA_dir> <armB_dir> <outDir> <keyFile> [--keys keys.txt] [--seed 20261212]
  只为 --keys 列出的病例出材料（compare-arms.py --list 的产物，即两臂交付有差别的病例）；不给则全部。
  outDir 下每例一个 <key>.md；keyFile 记录每例甲/乙对应哪一臂（不放进评审目录）。
内容只取医生/甲方面板看得到的部分（病历输入、追问、红旗、辨病辨证、西医主诊断与依据、病机、治则治法、处方、加减、
中成药、外治、调护、注意事项、随访），不带接口内部字段与签名。
"""
import json, os, sys, glob, random, re, hashlib, runpy
from pathlib import Path

diagnostic_only = runpy.run_path(str(Path(__file__).with_name("pair-input.py")))["diagnostic_only"]

args = sys.argv[1:]
def opt(name, default=None):
    return args[args.index(name) + 1] if name in args else default
pos = [a for i, a in enumerate(args) if not a.startswith("--") and (i == 0 or args[i - 1] not in ("--keys", "--seed"))]
A, B, OUT, KEYFILE = pos[:4]
only = set(open(opt("--keys")).read().split()) if opt("--keys") else None
rng = random.Random(int(opt("--seed", "20261212")))
os.makedirs(OUT, mode=0o700, exist_ok=True)

modes = set()

def load(d):
    result = {}
    for f in glob.glob(os.path.join(d, "*.r1.json")):
        row = json.load(open(f))
        modes.add(row.get("auditSkipMode", "customer"))
        if len(modes) > 1:
            raise ValueError("mixed input protocols")
        k = row["key"]
        if not k or k in result or os.path.basename(k) != k:
            raise ValueError("invalid or duplicate case key")
        result[k] = f
    return result

def j(x):
    return json.dumps(x, ensure_ascii=False)

def render_input(i):
    lines = [f"- 患者：{j({k:v for k,v in (i.get('patient') or {}).items() if k in ('age','sex','gender','weight','height')})}", f"- 主诉：{i.get('chiefComplaint')}"]
    if i.get("tcmLineagePreference") and i.get("tcmLineagePreference") != "unrestricted":
        lines.append(f"- 选定流派：{i.get('tcmLineagePreference')}")
    for k, v in (i.get("symptoms") or {}).items():
        lines.append(f"- {k}：{v}")
    for k, label in (("tongue", "舌象"), ("pulse", "脉象"), ("faceNote", "面色与神志"), ("vitals", "生命体征"),
                     ("allergyHistory", "过敏史"), ("medicationHistory", "用药史"), ("pastHistory", "既往史")):
        if i.get(k):
            lines.append(f"- {label}：{i[k] if isinstance(i[k], str) else j(i[k])}")
    for m in i.get("conversation") or []:
        lines.append(f"- 对话〈{m.get('role') or m.get('Role')}〉{m.get('content') or m.get('Content')}")
    return "\n".join(lines)

def render_output(d):
    L = []
    q = d.get("question") or {}
    if "auditSkipMode" in d:
        L.append("**追问决定** " + ("提问" if q["decision"] == "ask" else "直接进入下一步"))
    for qq in q.get("questions") or []:
        L.append(f"**追问**：{qq.get('question')}｜选项：{'；'.join(o.get('label','') for o in qq.get('options') or [])}")
    rf = d.get("redFlags") or {}
    L.append(f"**红旗**：{rf.get('gate')}；红旗项：{j(rf.get('redFlags') or [])}；提示：{j(rf.get('advisories') or [])}")
    m3 = (d.get("diagnose") or {}).get("structured") or {}
    o, t, p, w = m3.get("overview") or {}, m3.get("therapy") or {}, m3.get("pathogenesis") or {}, (m3.get("westernDiagnosis") or {}).get("primary") or {}
    if not m3:
        L.append("**辨病辨证**：（无结构化结果）")
    else:
        L.append(f"**中医诊断**：{o.get('tcmDiseaseName')} · {o.get('primarySyndrome')}" + (f"，兼{'、'.join(x if isinstance(x,str) else x.get('name','') for x in o.get('secondarySyndromes') or [])}" if o.get("secondarySyndromes") else ""))
        L.append(f"- 辨病依据：{o.get('tcmDiseaseRationale')}")
        L.append(f"- 辨证依据：{o.get('tcmDiagnosticRationale')}")
        for x in o.get("tcmDiseaseDifferentials") or []:
            L.append(f"- 中医鉴别（病）：{x.get('diseaseName')}｜{x.get('reason')}｜{x.get('distinguishingPoints')}")
        for x in o.get("tcmDifferentials") or []:
            L.append(f"- 中医鉴别（证）：{x.get('syndrome')}｜{x.get('reason')}｜{x.get('distinguishingPoints')}")
        L.append(f"**西医诊断**：{w.get('name')}；依据：{(w.get('supportingFacts') or [w.get('clinicalRationale')])[0] if (w.get('supportingFacts') or w.get('clinicalRationale')) else ''}")
        loc, nat = p.get("locationDifferentiation") or {}, p.get("natureDifferentiation") or {}
        L.append(f"**病机**：总病机：{p.get('summary') or o.get('overallPathogenesis')}；病位：{j(loc.get('items'))}；病性：{j(nat.get('items'))}（本虚{j(nat.get('rootDeficiency'))}，标实{j(nat.get('branchExcess'))}）")
        for n in p.get("chain") or []:
            L.append(f"- 病机链：{n.get('patientFact')} → {n.get('pathogenesis')} → {n.get('therapyDirection')}")
        for u in p.get("uncertainties") or []:
            L.append(f"- 待核实：{u.get('item') if isinstance(u, dict) else u}｜{u.get('reason') if isinstance(u, dict) else ''}")
        L.append(f"**治则治法**：{t.get('overallPrinciple')}；{t.get('overallMethod')}")
        L.append(f"- 选方方向：{o.get('recommendedFormulaDirection')}")
    m4 = (d.get("prescribe") or {}).get("structured") or {}
    f = m4.get("formula") or {}
    for c in f.get("candidates") or []:
        src = c.get("formulaSource") or {}
        L.append(f"**处方**：{c.get('name')}（出处：{src.get('citation') or src.get('source') or ''}）")
        L.append(f"- 方义：{c.get('formulaAnalysis')}")
        for h in c.get("herbs") or []:
            L.append(f"- {h.get('name')} {h.get('dose') if h.get('verificationTier') != 'identity_pending' else '待核定'} {h.get('prescriptionRole') or h.get('role') or ''}｜{h.get('function') or ''}" + (f"｜{h.get('decoctionRequirement')}" if h.get("decoctionRequirement") else ""))
        dc = c.get("decoction") or {}
        L.append(f"- 煎服：{dc.get('method')}｜{dc.get('administration')}")
        if c.get("notApplicable"):
            L.append(f"- 慎用与不适用：{c.get('notApplicable')}")
    for m in f.get("modifications") or []:
        L.append(f"**加减**：{m.get('trigger')} → {m.get('action')}{m.get('herbName')} {m.get('doseOrHandling') or ''}｜{m.get('reason') or ''}")
    for r in f.get("patentAndWestern") or []:
        L.append(f"**中成药/西药**：{r.get('name')}｜{r.get('correspondingProblem')}｜{r.get('relationship') or ''}｜{r.get('reason') or ''}｜{r.get('usageBoundary') or ''}｜{r.get('riskNote') or ''}")
    np_ = m4.get("nonPharma") or {}
    for k, label in (("diet", "饮食"), ("lifestyle", "起居"), ("emotion", "情志"), ("exercise", "运动"), ("acupointCare", "穴位保健")):
        if np_.get(k):
            L.append(f"**{label}**：{np_.get(k)}")
    for line in np_.get("precautions") or []:
        L.append(f"**注意**：{line}")
    for tc in np_.get("tcmTreatments") or []:
        L.append(f"**外治**：{tc.get('projectName')}｜{tc.get('treatmentContent') or ''}｜{tc.get('scheduleSuggestion') or ''}"
                 f"｜操作边界：{tc.get('techniqueBoundary') or ''}｜操作者：{tc.get('operatorRequirement') or ''}"
                 f"｜操作前核对：{'、'.join(tc.get('requiredChecks') or [])}")
    a = (d.get("assess") or {}).get("content") or ""
    # 随访正文里有给接口的 HTML 注释与结构化 JSON 块（DIAGNOSIS_JSON、审方状态），甲方面板不显示；整段去掉后全文给评审，不截断
    #（第一版截在 700 字、把注释原样给了评审，两臂的「通用」项都被判成工程用语与残句）。
    a = re.sub(r"<!--\s*DIAGNOSIS_JSON_START\s*-->[\s\S]*?<!--\s*DIAGNOSIS_JSON_END\s*-->", "", a)
    a = re.sub(r"<!--[\s\S]*?-->", "", a).strip()
    if a:
        L.append(f"**随访**：{a}")
    return "\n".join(L)

a, b = load(A), load(B)
if not a or a.keys() != b.keys() or (only is not None and not only.issubset(a)):
    raise ValueError("missing or unpaired cases")
keys = sorted(a)
if only is not None:
    keys = [k for k in keys if k in only]
mapping = {}
checksums = {}
excluded = []
for k in keys:
    da, db = json.load(open(a[k])), json.load(open(b[k]))
    changed = diagnostic_only(da, db, "--diagnostic-skip" in args)
    flip = rng.random() < 0.5
    first, second = (db, da) if flip else (da, db)
    mapping[k] = {"甲": "B" if flip else "A", "乙": "A" if flip else "B"}
    shared = da["input"]
    if changed:
        excluded.append(k)
        shared = {**shared, "conversation": da["sourceConversation"]}

    def side(row):
        if not changed:
            return render_output(row)
        reply = row["input"]["conversation"]
        actual = reply[0]["content"] if reply else "未追问，无补充对话"
        return f"**下游实际收到的对话** {actual}\n" + render_output(row)

    protocol = "两侧均按预定方案不补答。跳过句由测评驱动发送。\n" if "auditSkipMode" in da else ""
    if da.get("auditSkipMode") == "recorded-v1" and da["sourceConversation"]:
        protocol = "两侧均原样保留输入中的既往对话。本轮追问没有新增回答。\n"
    text = f"# 病例 {k}\n\n## 输入病历\n{protocol}{render_input(shared)}\n\n## 甲\n{side(first)}\n\n## 乙\n{side(second)}\n"
    checksums[k] = hashlib.sha256(text.encode()).hexdigest()
    with open(os.path.join(OUT, f"{k}.md"), "w") as fh:
        fh.write(text)
    os.chmod(os.path.join(OUT, f"{k}.md"), 0o600)
json.dump({"A": A, "B": B, "map": mapping, "panels": checksums,
           **({"diagnosticOnly": excluded} if excluded else {})}, open(KEYFILE, "w"), ensure_ascii=False, indent=1)
os.chmod(KEYFILE, 0o600)
print(f"panels={len(keys)} out={OUT}")
