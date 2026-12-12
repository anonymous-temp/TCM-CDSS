#!/usr/bin/env python3
"""成对盲评计分（重做 G4，2026-12-12）：按 panel-pair.py 的密钥把甲/乙还原成臂 A/B，统计每项错数、通过率与偏好。

用法：python3 -I tally-pair.py <verdictDir> <keyFile> [--json out.json] [--errors]
  通过 = 对 + 欠妥（甲方口径「欠妥算过」）；--errors 列出每条错项（病例、臂、项、原文片段、理由）。
"""
import glob, json, os, sys
from collections import Counter, defaultdict

args = sys.argv[1:]
pos = [a for i, a in enumerate(args) if not a.startswith("--") and (i == 0 or args[i - 1] != "--json")]
VD, KEY = pos[:2]
key = json.load(open(KEY))
mapping = key["map"]
ITEMS = ["红旗", "中医诊断", "诊断依据", "中医鉴别", "西医诊断", "治则治法", "病机分析", "选方", "配伍与剂量",
         "出处与方义", "随症加减", "中成药", "外治", "调护与注意事项", "复诊随访", "追问", "通用"]
errs = {"A": Counter(), "B": Counter()}
seen = {"A": Counter(), "B": Counter()}
clean = Counter(); prefer = Counter(); total = 0; err_list = []
for f in sorted(glob.glob(os.path.join(VD, "*.json"))):
    v = json.load(open(f)); case = v.get("case") or os.path.basename(f)[:-5]
    m = mapping.get(case)
    if not m:
        continue
    total += 1
    for side in ("甲", "乙"):
        arm = m[side]; s = v.get(side) or {}
        items = s.get("items") or {}
        n = 0
        for it in ITEMS:
            val = items.get(it)
            if val is None:
                continue
            seen[arm][it] += 1
            if str(val).startswith("错"):
                errs[arm][it] += 1; n += 1
        if n == 0:
            clean[arm] += 1
        for e in s.get("errors") or []:
            err_list.append((case, arm, e.get("item"), (e.get("quote") or "")[:80], (e.get("problem") or "")[:80]))
    p = v.get("prefer", "相当")
    prefer[m.get(p, "tie") if p in ("甲", "乙") else "tie"] += 1

out = {"A": key["A"], "B": key["B"], "cases": total, "clean": dict(clean), "prefer": dict(prefer),
       "errorsTotal": {a: sum(errs[a].values()) for a in "AB"},
       "items": {it: {a: {"err": errs[a][it], "n": seen[a][it],
                          "pass": round(100 * (1 - errs[a][it] / seen[a][it]), 1) if seen[a][it] else None} for a in "AB"}
                 for it in ITEMS}}
print(f"A={key['A']}\nB={key['B']}\ncases={total} clean A={clean['A']} B={clean['B']} prefer={dict(prefer)} "
      f"errors A={out['errorsTotal']['A']} B={out['errorsTotal']['B']}")
for it in ITEMS:
    r = out["items"][it]
    print(f"  {it:<8} A err {r['A']['err']:>3} pass {r['A']['pass']}   B err {r['B']['err']:>3} pass {r['B']['pass']}")
if "--errors" in args:
    for row in err_list:
        print(" | ".join(map(str, row)))
if "--json" in args:
    json.dump(out, open(args[args.index("--json") + 1], "w"), ensure_ascii=False, indent=1)
