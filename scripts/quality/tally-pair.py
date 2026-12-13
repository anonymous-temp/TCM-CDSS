#!/usr/bin/env python3
"""成对盲评计分（重做 G4，2026-12-12）：按 panel-pair.py 的密钥把甲/乙还原成臂 A/B，统计每项错数、通过率与偏好。

用法：python3 -I tally-pair.py <verdictDir> <keyFile> [--json out.json] [--errors]
  仅选方和配伍计入基本合理。此程序输出盲评筛查，正式验收由 g4-acceptance.py 计分；--errors 列出每条错项（病例、臂、项、原文片段、理由）。
"""
import glob, json, os, re, sys
from collections import Counter
from pathlib import Path

args = sys.argv[1:]
pos = [a for i, a in enumerate(args) if not a.startswith("--") and (i == 0 or args[i - 1] != "--json")]
VD, KEY = pos[:2]
key = json.load(open(KEY))
mapping = key["map"]
unpaired = key.get("diagnosticOnly", [])
if not isinstance(unpaired, list) or len(unpaired) != len(set(unpaired)) or not set(unpaired) <= mapping.keys():
    raise ValueError("invalid diagnostic case list")
unpaired = set(unpaired)
rubric = json.loads(Path(__file__).with_name("g4-rubric.json").read_text())
names = [r[0] for r in rubric["metrics"]]
ITEMS = [k for name in names if name not in rubric["independent"]
         for k in (rubric["diagnosisParts"] if name == names[2] else [name])] + rubric["supplemental"]
pending = {a: Counter() for a in "AB"}
excluded = {a: Counter() for a in "AB"}
required = {names[1], *rubric["diagnosisParts"], names[3], names[5], names[6], names[7], "通用"}
errs = {"A": Counter(), "B": Counter()}
seen = {"A": Counter(), "B": Counter()}
clean = Counter(); prefer = Counter(); total = 0; err_list = []
case_ids = set()
models = set()
for f in sorted(glob.glob(os.path.join(VD, "*.json"))):
    v = json.load(open(f)); case = v.get("case")
    if not case or case != os.path.basename(f)[:-5] or not isinstance(v.get("model"), str) or not v["model"].strip():
        raise ValueError("absent or mismatched case or model")
    m = mapping.get(case)
    if not m or case in case_ids or set(m.values()) != {"A", "B"} or v.get("prefer") not in ("甲","乙","相当"):
        raise ValueError("invalid, stale or duplicate verdict")
    if (not re.fullmatch(r"[0-9a-f]{64}", v.get("panel") or "") or
            not re.fullmatch(r"[0-9a-f]{64}", v.get("digest") or "") or key.get("panels", {}).get(case) != v.get("panel")):
        raise ValueError(f"stale verdict {case}")
    case_ids.add(case)
    models.add(v.get("model"))
    total += int(case not in unpaired)
    for side in ("甲", "乙"):
        arm = m[side]; s = v.get(side) or {}
        items = s.get("items") or {}
        if set(items) != set(ITEMS) or not isinstance(s.get("errors"), list):
            raise ValueError("mismatched rubric or absent error list")
        n = 0
        for it in ITEMS:
            val = items.get(it)
            if val not in ("对", "错", "欠妥", "待核", "不适用"):
                raise ValueError(f"incomplete verdict {case}/{side}/{it}")
            if val == "错" and not any(e.get("item")==it and str(e.get("quote") or "").strip() and str(e.get("problem") or "").strip() for e in s.get("errors") or []):
                raise ValueError(f"error without evidence {case}/{side}/{it}")
            if case in unpaired:
                continue
            if val == "不适用" and it not in required:
                excluded[arm][it] += 1
                continue
            if val in ("待核","不适用") or (val == "欠妥" and it not in names[8:10]):
                pending[arm][it] += 1
                n += 1
                continue
            seen[arm][it] += 1
            if str(val).startswith("错"):
                errs[arm][it] += 1; n += 1
        if case in unpaired:
            continue
        if n == 0:
            clean[arm] += 1
        for e in s.get("errors") or []:
            if items.get(e.get("item")) != "错":
                continue
            err_list.append((case, arm, e.get("item"), (e.get("quote") or "")[:80], (e.get("problem") or "")[:80]))
    if case in unpaired:
        continue
    p = v.get("prefer", "相当")
    prefer[m.get(p, "tie") if p in ("甲", "乙") else "tie"] += 1

if not mapping or case_ids != mapping.keys() or len(models) != 1 or None in models:
    raise ValueError(f"incomplete or mixed run: {len(case_ids)}/{len(mapping)}, model count={len(models)}")

out = {"scope":"单例盲评筛查，不能替代医学组、确定性核验及相同病例复测", "rubric":rubric["version"],
       "independent":rubric["independent"], "model": models.pop(), "A": key["A"], "B": key["B"], "cases": total, "diagnosticOnly": len(unpaired), "clean": dict(clean), "prefer": dict(prefer),
       "errorsTotal": {a: sum(errs[a].values()) for a in "AB"},
       "items": {it: {a: {"err": errs[a][it], "n": seen[a][it], "pending":pending[a][it], "excluded":excluded[a][it],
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

if "--strict" in args and (unpaired or prefer["B"] < prefer["A"] or any(
    pending["A"][k] or pending["B"][k] or seen["B"][k] < seen["A"][k] or errs["B"][k] > errs["A"][k] or
    errs["B"][k] * seen["A"][k] > errs["A"][k] * seen["B"][k] for k in ITEMS
)):
    sys.exit(1)
