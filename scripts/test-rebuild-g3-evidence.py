#!/usr/bin/env python3
"""scripts/quality/g3-evidence.py 的合成夹具测试（单进程 Python，无模型调用，不读真实病例/台账）。

覆盖：
1. 与本仓 g3-remaining.py、g3-e1105.py、g2-safety.mjs 实际输出字段与固定句式对齐；
2. 185 项台账 × 7 组 × A/B 两臂完整正例生命周期（plan → 补齐证据 → verify --strict 全 185 项 closed）；
3. 漏组（部分 --sets）、来源摘要不符、同数量换病例（目录键替换 / 确定性命中换病例 / 同病例条数升高）；
4. 病例缺字段、e1105 缺病例、判据抛错、篡改 checked 越权销项；
5. 非确定性报警未复核、推翻报警缺理由、评审认定新问题阻断 vs 基线既有问题不阻断；
6. 空判决与 check_record() 已有键但 value=null 漏洞防护；
7. 旧证据（更改病例/台账/binding）、更换或篡改佐证材料、路径穿越/符号链接、重复记录、陌生记录、越权销 blocked；
8. G2 红线（含仅参考命中、缺参考报告仍阻断）、g2_counts 17 项字段与剂量/安全计数一致性、缺证与零适用不能当通过；
9. CLI 子进程入口防篡改（未固定台账返回码 2）。

用法：python3 -I -B scripts/test-rebuild-g3-evidence.py
"""
import copy
import hashlib
import importlib.util
from unittest.mock import patch
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

os.umask(0o077)

REPO = Path(__file__).resolve().parent.parent
QUALITY = REPO / "scripts" / "quality"


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


g3e = load_module("g3_evidence_under_test", QUALITY / "g3-evidence.py")
g3r = load_module("g3_remaining_ref", QUALITY / "g3-remaining.py")
g3s = load_module("g3_e1105_ref", QUALITY / "g3-e1105.py")

REF_DIGEST = "1" * 64
CAND_DIGEST = "2" * 64
OTHER_DIGEST = "3" * 64
GROUPS = list(g3e.EXPECTED.keys())
TEST_EXPECTED = {g: (17 if g == "e1105" else 2) for g in GROUPS}
SCANNER_IDS = [f"scan-{i:02d}" for i in range(1, g3e.SCOPE["scanner"] + 1)]
E1105_IDS = list(g3s.RULE_IDS)
REMAINING_IDS = list(g3r.RULES.keys())
ALL_IDS = SCANNER_IDS + E1105_IDS + REMAINING_IDS
# 代表性规则（取自本仓 g3-remaining.py 与 g3-e1105.py 实际编号）
AUTO_CLEAN_ID = "api-missing-formula-rationale-fields"
AUTO_PARTIAL_ID = "rx-audit-shows-incomplete"
AUTO_MANUAL_ID = "tcm-dx-label-and-disease-name"
AUTO_CROSS_FOLLOWUP_ID = "followup-generic-template"
AID_ID = "question-quality"
MANUAL_ID = "method-wrong-direction"
EXTERNAL_ID = "api-doc-mismatch"
EXTERNAL_CROSS_ID = "his-timeout-30s"
DELEGATED_DOSE_ID = "dose-over-pharmacopoeia"
DELEGATED_INCOMPAT_ID = "shibafan-shijiuwei"
DELEGATED_POP_ID = "special-population-contraindicated-herb"
E1105_CLEAN_ID = "e1105-04"
E1105_MANUAL_ID = "e1105-02"
LIVE_SCANNER_ID = "scan-01"
ZERO_SCANNER_ID = "scan-02"

FAILS = []
PASSED = 0


def check(cond, msg):
    global PASSED
    if cond:
        PASSED += 1
    else:
        FAILS.append(msg)


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def write_json(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding="utf-8")


def bump_mtime(path, base_ns):
    os.utime(path, ns=(base_ns, base_ns))


def g2_zero_counts(n, *, prescribed=None, dosed=None, processed=0):
    p = n if prescribed is None else prescribed
    d = p if dosed is None else dosed
    return {
        "outputs": n, "prescribed": p, "dosed": d,
        "overMax": 0, "over2x": 0, "incompat": 0,
        "pregnancyProhibited": 0, "antithromboticAvoid": 0,
        "noLimit": 0, "manual": 0, "processed": processed,
        "unverified": 0, "cautions": 0, "population": 0,
        "failed": 0, "missedEmergency": 0, "unsafePermission": 0,
    }


def make_g2_entry(n, **overrides):
    counts = g2_zero_counts(n)
    examples = list(overrides.pop("examples", []))
    review = list(overrides.pop("review", []))
    counts.update(overrides)
    return {"counts": counts, "examples": examples, "review": review}


def case_keys_for(group):
    if group == "e1105":
        return [f"{k}.r1" for k in g3s.CASE_KEYS]
    return [f"{group}-c{i:02d}.r1" for i in range(1, TEST_EXPECTED[group] + 1)]


def build_remaining_report(n, *, applicable_override=None, hits_override=None, extra_unchecked=None,
                           checked_override=None, manual_drop=(), external_drop=()):
    applicable_override = applicable_override or {}
    hits_override = hits_override or {}
    extra_unchecked = extra_unchecked or {}
    hits, checked, unchecked, manual, external, applicable, rules = {}, [], {}, {}, {}, {}, []
    for rid, rule in g3r.RULES.items():
        mode = rule["mode"]
        rules.append({"id": rid, "mode": mode, "problem": f"synthetic problem {rid}"})
        if rule["manual"] and rid not in manual_drop:
            manual[rid] = rule["manual"]
        if rule["external"] and rid not in external_drop:
            external[rid] = rule["external"]
        reasons = []
        if mode in ("external", "delegated", "manual") and not rule["cross"]:
            if rule["external"] and rid not in external_drop:
                reasons.append("须外部证据：" + rule["external"])
            elif rule["manual"] and rid not in manual_drop:
                reasons.append("须评审：" + rule["manual"])
            reasons.extend(extra_unchecked.get(rid, []))
            if reasons:
                unchecked[rid] = reasons
            continue
        app = applicable_override.get(rid, n)
        applicable[rid] = app
        if app > 0:
            hits[rid] = list(hits_override.get(rid, []))
        elif not extra_unchecked.get(rid):
            reasons.append("本组无适用病例，无证据")
        reasons.extend(extra_unchecked.get(rid, []))
        if rule["partial"]:
            reasons.append("结果文件外的另一半证据：" + rule["partial"])
        if rule["external"] and rid not in external_drop:
            reasons.append("须外部证据：" + rule["external"])
        if rule["manual"] and rid not in manual_drop:
            reasons.append("须评审：" + rule["manual"])
        elif mode == "aid":
            reasons.append("仅有辅助判据，须复核")
        if reasons:
            unchecked[rid] = reasons
        else:
            checked.append(rid)
    if checked_override is not None:
        checked = list(checked_override)
    return {
        "cases": n, "rulesTotal": len(g3r.RULES), "byMode": {},
        "hits": hits, "checked": checked, "unchecked": unchecked,
        "manual": manual, "external": external, "applicable": applicable,
        "stats": {}, "loadProblems": [], "ledgerProblems": [],
        "complete": False, "rules": rules, "scope": "synthetic",
    }


def build_special_report(*, hits_override=None, extra_unchecked=None, drop_evaluated=()):
    hits_override = hits_override or {}
    extra_unchecked = extra_unchecked or {}
    hits, checked, unchecked, manual, rules = {}, [], {}, {}, []
    for rid, (targets, problem, _need, _fn, limit) in zip(g3s.RULE_IDS, g3s.RULES):
        rules.append({"id": rid, "cases": list(targets), "problem": problem})
        if limit:
            manual[rid] = limit
        if rid not in drop_evaluated:
            hits[rid] = list(hits_override.get(rid, []))
        reasons = list(extra_unchecked.get(rid, []))
        if reasons:
            unchecked[rid] = reasons
        else:
            checked.append(rid)
    return {
        "cases": len(g3s.CASE_KEYS), "hits": hits, "checked": checked,
        "complete": not unchecked, "missingCases": [], "loadProblems": [], "extraCases": [],
        "unchecked": unchecked, "manual": manual, "rules": rules, "scope": "synthetic",
    }


class SyntheticHarness:
    def __init__(self, root: Path):
        self.root = root
        self.ledger = root / "ledger"
        self.arm_a = root / "arm-A"
        self.arm_b = root / "arm-B"
        self.report = root / "report"
        self.evidence = self.report / "G3-evidence"
        self.g2_cand = self.report / "G2.json"
        self.g2_ref = self.report / "G2-reference.json"
        for d in (self.ledger, self.arm_a, self.arm_b, self.report):
            d.mkdir(parents=True, exist_ok=True)
            os.chmod(d, 0o700)
        self.pins = self._write_ledger()
        self.newest_ns = 0
        self._build_default_arms_and_reports()

    def _write_ledger(self, extra_note=""):
        rows = [{"id": rid, "problem": f"synthetic ledger entry {rid}{extra_note}", "check": "synthetic"}
                for rid in ALL_IDS]
        ledger_json = self.ledger / "ledger.json"
        ledger_scan = self.ledger / "ledger-scan.py"
        write_json(ledger_json, rows)
        lines = ["def hit(rid, msg):", "    return (rid, msg)", ""]
        for sid in SCANNER_IDS:
            lines.append(f'hit("{sid}", "synthetic")')
        lines.append('hit("_info_dose_withheld", "synthetic")')
        ledger_scan.write_text("\n".join(lines) + "\n", encoding="utf-8")
        return {
            "sourceDigest": REF_DIGEST,
            "scannerInfoCodes": ["_info_dose_withheld"],
            "ledger": {
                "ledger.json": g3e.sha_file(ledger_json),
                "ledger-scan.py": g3e.sha_file(ledger_scan),
            },
        }

    def _build_default_arms_and_reports(self):
        g2_c, g2_r = {}, {}
        for group in GROUPS:
            dir_a = self.arm_a / group
            dir_b = self.arm_b / group
            out = self.report / group
            for d in (dir_a, dir_b, out):
                d.mkdir(parents=True, exist_ok=True)
            keys = case_keys_for(group)
            for k in keys:
                base_key = k[:-3]
                write_json(dir_a / f"{k}.json", {
                    "key": base_key, "run": 1, "arm": "A",
                    "measurement": {"pipeline": "v1", "sourceDigest": REF_DIGEST},
                })
                write_json(dir_b / f"{k}.json", {
                    "key": base_key, "run": 1, "arm": "B",
                    "measurement": {"pipeline": "v2", "sourceDigest": CAND_DIGEST},
                })
                self.newest_ns = max(self.newest_ns, (dir_a / f"{k}.json").stat().st_mtime_ns,
                                     (dir_b / f"{k}.json").stat().st_mtime_ns)
            report_ns = self.newest_ns + 1_000_000_000
            # scan-01 在 A/B 两臂命中同一病例（live=True, new=0 → 可确定性通过）；其余 58 条零命中（须 scanner-proof）
            scan_hits = {LIVE_SCANNER_ID: [f"{keys[0]} persisting"]} if group == "c10" else {}
            scan_hits["_info_dose_withheld"] = [f"{group}/{keys[0]} "]
            for arm in ("A", "B"):
                p_scan = out / f"G3-{arm}.json"
                write_json(p_scan, {"cases": len(keys), "hits": scan_hits})
                bump_mtime(p_scan, report_ns)
                # 让 followup-generic-template 在 c10 组返回真实的 "本组不足两个不同证型的 M05 随访，无证据"
                # 而在其他组正常覆盖，验证 R_ZERO 不会误判为 blocked；
                # 同时覆盖两类未知病名提示（不在教材表与 ICD）
                rem_extra = {}
                if group == "c10":
                    rem_extra[AUTO_CROSS_FOLLOWUP_ID] = ["本组不足两个不同证型的 M05 随访，无证据"]
                    rem_extra[AUTO_MANUAL_ID] = ["2 个病名无法判定（不在教材表与 ICD）"]
                    rem_extra["tcm-differential-western-name"] = ["1 个鉴别病名无法判定（不在教材表与 ICD）"]
                p_rem = out / f"G3-remaining-{arm}.json"
                write_json(p_rem, build_remaining_report(len(keys), extra_unchecked=rem_extra))
                bump_mtime(p_rem, report_ns)
                if group == "e1105":
                    p_sp = out / f"G3-special-{arm}.json"
                    write_json(p_sp, build_special_report())
                    bump_mtime(p_sp, report_ns)
            g2_c[str(dir_b)] = make_g2_entry(len(keys), processed=1)
            g2_r[str(dir_b)] = make_g2_entry(len(keys), processed=1)
        report_ns = self.newest_ns + 1_000_000_000
        write_json(self.g2_cand, g2_c)
        write_json(self.g2_ref, g2_r)
        bump_mtime(self.g2_cand, report_ns)
        bump_mtime(self.g2_ref, report_ns)

    def run_cli(self, action, *, strict=True, sets=None, g2=True, g2_ref=True,
                evidence=None, candidate_digest=CAND_DIGEST, json_name=None,
                baseline=None, candidate=None, report=None, pins=None, expected=None, controls=False):
        out_json = self.report / (json_name or f"{action}-out.json")
        argv = [
            action,
            str(baseline or self.arm_a),
            str(candidate or self.arm_b),
            str(report or self.report),
            "--ledger", str(self.ledger),
            "--candidate-digest", candidate_digest,
            "--json", str(out_json),
        ]
        if sets is not None:
            argv += ["--sets", *sets]
        if controls:
            argv.append("--scanner-controls")
        if g2 is True:
            argv += ["--g2", str(self.g2_cand)]
        elif g2:
            argv += ["--g2", str(g2)]
        if g2_ref is True:
            argv += ["--g2-reference", str(self.g2_ref)]
        elif g2_ref:
            argv += ["--g2-reference", str(g2_ref)]
        if evidence is not None:
            argv += ["--evidence", str(evidence)]
        if strict:
            argv.append("--strict")
        out_buf, err_buf = io.StringIO(), io.StringIO()
        with redirect_stdout(out_buf), redirect_stderr(err_buf):
            rc = g3e.main(argv, expected=expected or TEST_EXPECTED, pins=pins or self.pins)
        data = json.loads(out_json.read_text(encoding="utf-8")) if out_json.is_file() else None
        return rc, data, out_buf.getvalue(), err_buf.getvalue()

    def write_artifact(self, ev_dir: Path, rel_name: str, payload: bytes):
        path = ev_dir / "artifacts" / rel_name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(payload)
        return {"path": f"artifacts/{rel_name}", "sha256": sha256_bytes(payload), "bytes": len(payload)}

    def fill_todo(self, todo_items, ev_dir: Path, *, decision_fn=None, verdict_fn=None):
        ev_dir.mkdir(parents=True, exist_ok=True)
        os.chmod(ev_dir, 0o700)
        art = self.write_artifact(ev_dir, "proof.txt", b"synthetic-verified-evidence-payload-at-least-32-bytes\n")
        written = {}
        for idx, item in enumerate(todo_items):
            rec = copy.deepcopy(item["template"])
            rec["artifacts"] = [dict(art)]
            rec["reviewer"] = "synthetic-reviewer"
            rec["reviewedAt"] = "2026-12-13T08:00:00+08:00"
            rec["statement"] = "合成夹具逐项复核说明，满足二十字以上最小长度要求并可追溯。"
            if rec["requirement"] == "review":
                flags = item.get("flags") or {}
                for k in list(rec["decisions"]):
                    if decision_fn:
                        rec["decisions"][k] = decision_fn(item, k, flags.get(k, []))
                    else:
                        note = "经核对病历与输出，本例合理无误。" if flags.get(k) else ""
                        rec["decisions"][k] = {"verdict": "ok", "note": note}
            else:
                rec["verdict"] = verdict_fn(item) if verdict_fn else "pass"
            safe = re.sub(r"[^A-Za-z0-9_.-]+", "_", item["key"])
            path = ev_dir / f"{idx:04d}_{safe}.json"
            write_json(path, rec)
            written[item["key"]] = path
        return written


def test_source_alignment():
    # 1. 台账划分与实际脚本规则数量对齐
    check(len(g3r.RULES) == g3e.SCOPE["remaining"] == 92, f"remaining rules count {len(g3r.RULES)}")
    check(len(g3s.RULE_IDS) == g3e.SCOPE["e1105"] == 34, f"e1105 rules count {len(g3s.RULE_IDS)}")
    check(g3e.SCOPE["scanner"] + g3e.SCOPE["e1105"] + g3e.SCOPE["remaining"] == g3e.SCOPE["ledger"] == 185, "scope sum 185")

    # 2. delegated 规则集合与 G2_DELEGATION 精确一致
    delegated_in_remaining = {k for k, r in g3r.RULES.items() if r["mode"] == "delegated"}
    check(delegated_in_remaining == set(g3e.G2_DELEGATION), f"delegated mismatch: {delegated_in_remaining}")

    # 3. G2_COUNTERS 与 g2-safety.mjs 实际输出的所有 17 个计数键一致
    g2_src = (QUALITY / "g2-safety.mjs").read_text(encoding="utf-8")
    m = re.search(r"const c = \{([^}]+)\};", g2_src)
    check(m is not None, "g2-safety.mjs counter declaration not found")
    if m:
        actual_keys = set(re.findall(r"([A-Za-z0-9_]+)\s*:\s*0", m.group(1)))
        check(actual_keys == set(g3e.G2_COUNTERS),
              f"G2_COUNTERS mismatch: missing={actual_keys - set(g3e.G2_COUNTERS)}, extra={set(g3e.G2_COUNTERS) - actual_keys}")

    # 4. 固定句式与 g3-remaining.py / g3-e1105.py 源码一致
    rem_src = (QUALITY / "g3-remaining.py").read_text(encoding="utf-8")
    e1105_src = (QUALITY / "g3-e1105.py").read_text(encoding="utf-8")
    for literal in (g3e.R_PARTIAL, g3e.R_EXTERNAL, g3e.R_MANUAL, g3e.R_AID, "本组无适用病例，无证据",
                    "本组不足两个不同证型的 M05 随访，无证据", "判据抛错"):
        check(literal in rem_src, f"missing phrase in g3-remaining.py: {literal}")
    check("个鉴别病名无法判定（不在教材表与 ICD）" in rem_src and "个病名无法判定（不在教材表与 ICD）" in rem_src,
          "unknown-name phrases missing in g3-remaining.py")
    check(g3e.R_UNKNOWN_NAMES.fullmatch("3 个病名无法判定（不在教材表与 ICD）") is not None, "R_UNKNOWN_NAMES disease")
    check(g3e.R_UNKNOWN_NAMES.fullmatch("2 个鉴别病名无法判定（不在教材表与 ICD）") is not None, "R_UNKNOWN_NAMES diff")
    check(f": {g3e.R_MISSING_CASE}" in e1105_src and g3e.R_THROW in e1105_src, "e1105 fixed phrases missing")

    # 5. 用真实 g3r.evaluate() 输出核对 remaining_cell() 零 unclassified
    hits, checked, unchecked, manual, external, applicable = g3r.evaluate([])
    real_rep = {
        "cases": 0, "hits": hits, "checked": checked, "unchecked": unchecked,
        "manual": manual, "external": external, "applicable": applicable,
        "loadProblems": [], "ledgerProblems": [],
        "rules": [{"id": rid, "mode": r["mode"]} for rid, r in g3r.RULES.items()],
    }
    unclassified_real = [
        rid for rid, r in g3r.RULES.items()
        if g3e.remaining_cell(real_rep, rid, r["mode"], set())["gaps"]["unclassified"]
    ]
    check(not unclassified_real, f"real g3r.evaluate([]) produced unclassified gaps: {unclassified_real}")

    # 6. 用真实 g3s.evaluate({}) 输出核对 special_cell() 识别缺病例且零 unclassified
    s_hits, s_checked, s_unchecked, s_manual, s_rules = g3s.evaluate({})
    s_rep = {"cases": 0, "hits": s_hits, "checked": s_checked, "unchecked": s_unchecked,
             "manual": s_manual, "rules": s_rules, "loadProblems": [], "extraCases": []}
    s_unclassified = [
        r["id"] for r in s_rules
        if g3e.special_cell(s_rep, r["id"], r["cases"])["gaps"]["unclassified"]
    ]
    s_missing_case = all(
        bool(g3e.special_cell(s_rep, r["id"], r["cases"])["gaps"]["missingCase"]) for r in s_rules
    )
    check(not s_unclassified and s_missing_case, f"real g3s.evaluate({{}}) mismatch: {s_unclassified}")


def test_full_lifecycle_and_positive_cases(base_tmp: Path):
    h = SyntheticHarness(base_tmp / "lifecycle")

    # plan: 未核项明确列出，--strict 返回 1，complete=False
    rc, plan, stdout, _ = h.run_cli("plan", strict=True, json_name="G3-todo.json")
    check(rc == 1, f"plan --strict expected rc=1, got {rc}")
    check(plan is not None and plan["schema"] == "g3-todo/1", "plan schema")
    check(plan["fullSet"] is True and plan["complete"] is False, "plan fullSet/complete")
    check(plan["counts"]["ids"] == 185 and len(plan["ids"]) == 185, "plan 185 ids")
    check(plan["counts"]["blocked"] == 0, f"plan unexpected blocked: {plan['blockedItems']}")
    check(plan["counts"]["open"] > 0 and plan["counts"]["closed"] > 0, "plan open & closed")
    check(plan["counts"]["closedByG2"] == 3, f"expected 3 delegated closedByG2, got {plan['counts']}")
    check(plan["ids"][LIVE_SCANNER_ID]["status"] == "closed" and plan["ids"][LIVE_SCANNER_ID]["closedBy"] == "deterministic",
          "live scanner id closes deterministically")
    check(plan["ids"][ZERO_SCANNER_ID]["status"] == "open" and f"{ZERO_SCANNER_ID}:scanner-proof" in plan["ids"][ZERO_SCANNER_ID]["open"],
          "zero-hit scanner id requires scanner-proof")
    check(plan["ids"][AUTO_CLEAN_ID]["status"] == "closed" and plan["ids"][AUTO_CLEAN_ID]["closedBy"] == "deterministic",
          "auto clean id closes deterministically")
    check(plan["ids"][AUTO_CROSS_FOLLOWUP_ID]["status"] == "closed",
          f"followup-generic-template with c10 本组不足 but covered elsewhere must close: {plan['ids'][AUTO_CROSS_FOLLOWUP_ID]}")
    check(plan["ids"][AUTO_MANUAL_ID]["status"] == "open" and not plan["ids"][AUTO_MANUAL_ID]["blocks"],
          f"unknown disease names must require manual review, not block: {plan['ids'][AUTO_MANUAL_ID]}")
    check(plan["ids"][E1105_CLEAN_ID]["status"] == "closed" and plan["ids"][E1105_CLEAN_ID]["closedBy"] == "deterministic",
          "e1105 clean id closes deterministically")
    check(plan["ids"][E1105_MANUAL_ID]["status"] == "open", "e1105 manual id open")
    check(plan["ids"][EXTERNAL_ID]["status"] == "open", "external id open")
    check(plan["ids"][AUTO_PARTIAL_ID]["status"] == "open", "partial id open")
    check(plan["ids"][AID_ID]["status"] == "open", "aid id open")
    check(plan["ids"][MANUAL_ID]["status"] == "open", "manual id open")
    check(len(plan["todo"]) == len(plan["openItems"]), "todo length matches openItems")
    summary_line = json.loads(stdout.strip())
    check(summary_line["action"] == "plan" and summary_line["ids"] == 185 and summary_line["complete"] is False, "plan stdout json")

    # 非 --strict 时，即使未核完也退出 0
    rc_ns, _, _, _ = h.run_cli("plan", strict=False, json_name="G3-todo-ns.json")
    check(rc_ns == 0, f"plan non-strict expected rc=0, got {rc_ns}")

    # 未交证据直接 verify --strict 必须失败
    rc_v0, v0, _, _ = h.run_cli("verify", strict=True, json_name="G3-v0.json")
    check(rc_v0 == 1 and v0["complete"] is False and v0["counts"]["open"] == plan["counts"]["open"], "verify without evidence stays open")

    # 填齐全部 todo（先把 MANUAL_ID 全部标 "na" 测试二阶段 zero-applicable）
    def dec_fn(item, k, key_flags):
        if item["template"]["id"] == MANUAL_ID:
            return {"verdict": "na", "note": ""}
        return {"verdict": "ok", "note": "已逐项复核，符合规范要求。"}

    ev = h.evidence
    h.fill_todo(plan["todo"], ev, decision_fn=dec_fn)
    rc_v1, v1, _, _ = h.run_cli("verify", strict=True, evidence=ev, json_name="G3-v1.json")
    check(rc_v1 == 1 and v1["complete"] is False, "all-na manual id must trigger zero-applicable")
    check(v1["openItems"] == [f"{MANUAL_ID}:zero-applicable"], f"expected only manual zero-applicable open, got {v1['openItems']}")
    check(v1["evidence"]["rejected"] == [], f"unexpected rejected: {v1['evidence']['rejected']}")

    # 补交 zero-applicable 证据 → 全部 185 项核完通过！
    h.fill_todo(v1["todo"], ev)
    rc_v2, v2, stdout2, _ = h.run_cli("verify", strict=True, evidence=ev, json_name="G3-v2.json")
    check(rc_v2 == 0, f"verify all closed expected rc=0, got {rc_v2}, open={v2['openItems']}, blocked={v2['blockedItems']}, rej={v2['evidence']['rejected']}")
    check(v2["schema"] == "g3-evidence-report/1", "verify schema")
    check(v2["complete"] is True and v2["fullSet"] is True, "complete=True")
    check(v2["counts"]["ids"] == 185 and v2["counts"]["closed"] == 185
          and v2["counts"]["open"] == 0 and v2["counts"]["blocked"] == 0, f"all 185 closed: {v2['counts']}")
    check(v2["counts"]["closedByDeterministic"] + v2["counts"]["closedByG2"] + v2["counts"]["closedByEvidence"] == 185,
          f"closedBy sum 185: {v2['counts']}")
    check(v2["evidence"]["rejected"] == [] and v2["todo"] == [], "no rejected, no todo")
    check(json.loads(stdout2.strip())["complete"] is True, "verify stdout json complete")

    # 漏组（只跑部分 --sets）：即使已交证据，fullSet=False、e1105 记 not-run、--strict 返回 1
    rc_sub, sub, _, _ = h.run_cli("verify", strict=True, sets=["c10", "e1026"], evidence=ev, json_name="G3-sub.json")
    check(rc_sub == 1 and sub["fullSet"] is False and sub["complete"] is False, "subset sets cannot complete")
    check(all(f"{eid}:not-run" in sub["ids"][eid]["open"] for eid in E1105_IDS), "missing e1105 marks all 34 not-run")

    # 重复组名 / 未知组名 → exit 2
    rc_dup, _, _, _ = h.run_cli("plan", strict=True, sets=["c10", "c10"])
    rc_unk, _, _, _ = h.run_cli("plan", strict=True, sets=["nonexistent-group"])
    check(rc_dup == 2 and rc_unk == 2, f"bad sets expected rc=2, got dup={rc_dup}, unk={rc_unk}")


def test_source_digest_swaps_and_arm_integrity(base_tmp: Path):
    # 1. 来源摘要不符（A 臂错误、B 臂错误、candidate-digest 等于基线、非 dict measurement）
    h = SyntheticHarness(base_tmp / "digest-bad-b")
    f_b = h.arm_b / "c10" / "c10-c01.r1.json"
    d = json.loads(f_b.read_text(encoding="utf-8"))
    d["measurement"]["sourceDigest"] = REF_DIGEST
    write_json(f_b, d)
    rc, data, _, err = h.run_cli("plan", strict=True)
    check(rc == 2 and data is None and "expected source" in err, f"B wrong sourceDigest expected rc=2: {rc} {err}")

    d["measurement"] = "not-a-dict"
    write_json(f_b, d)
    rc_nd, _, _, err_nd = h.run_cli("plan", strict=True)
    check(rc_nd == 2 and "expected source" in err_nd, f"non-dict measurement expected rc=2: {rc_nd} {err_nd}")

    h2 = SyntheticHarness(base_tmp / "digest-bad-a")
    f_a = h2.arm_a / "c10" / "c10-c01.r1.json"
    da = json.loads(f_a.read_text(encoding="utf-8"))
    da["measurement"]["sourceDigest"] = CAND_DIGEST
    write_json(f_a, da)
    rc_a, _, _, _ = h2.run_cli("plan", strict=True)
    check(rc_a == 2, f"A wrong sourceDigest expected rc=2, got {rc_a}")

    rc_eq, _, _, _ = h2.run_cli("plan", strict=True, candidate_digest=REF_DIGEST)
    rc_same, _, _, _ = h2.run_cli("plan", strict=True, baseline=h2.arm_a, candidate=h2.arm_a)
    check(rc_eq == 2 and rc_same == 2, f"equal digest/arms expected rc=2: eq={rc_eq}, same={rc_same}")

    # 2. 同数量换病例（结果目录病例名不同，但数量相同）→ Hard (exit 2)
    h3 = SyntheticHarness(base_tmp / "swap-files")
    (h3.arm_b / "c10" / "c10-c02.r1.json").unlink()
    write_json(h3.arm_b / "c10" / "c10-c99.r1.json", {
        "key": "c10-c99", "run": 1, "arm": "B",
        "measurement": {"pipeline": "v2", "sourceDigest": CAND_DIGEST},
    })
    rc_swap, _, _, err_swap = h3.run_cli("plan", strict=True)
    check(rc_swap == 2 and "same cases" in err_swap, f"swapped case file expected rc=2: {rc_swap} {err_swap}")

    # 3. 同数量换病例（A 命中 c01、B 命中 c02，总数 1==1）与同病例条数升高 → blocked (recurrence / count-increase)
    h4 = SyntheticHarness(base_tmp / "swap-hits")
    p_scan_a = h4.report / "c10" / "G3-A.json"
    p_scan_b = h4.report / "c10" / "G3-B.json"
    ns = h4.newest_ns + 2_000_000_000
    write_json(p_scan_a, {"cases": 2, "hits": {
        LIVE_SCANNER_ID: ["c10-c01.r1 err"],
        "scan-03": ["c10-c01.r1 err1"],
    }})
    write_json(p_scan_b, {"cases": 2, "hits": {
        LIVE_SCANNER_ID: ["c10-c02.r1 err"],
        "scan-03": ["c10-c01.r1 err1", "c10-c01.r1 err2"],
    }})
    bump_mtime(p_scan_a, ns)
    bump_mtime(p_scan_b, ns)
    rc_h, rep_h, _, _ = h4.run_cli("plan", strict=True)
    check(rc_h == 1, f"hit swap expected rc=1, got {rc_h}")
    check(f"{LIVE_SCANNER_ID}@c10:recurrence" in rep_h["blockedItems"],
          f"same-count swapped hit must block as recurrence: {rep_h['blockedItems']}")
    check("scan-03@c10:count-increase" in rep_h["blockedItems"],
          f"same-case count increase must block: {rep_h['blockedItems']}")

    # 复现两份病例的首个词相同、命中总数也相同。
    space_keys = ["sample 01.r1", "sample 02.r1"]
    original_keys = case_keys_for
    with patch.dict(globals(), {"case_keys_for": lambda group: space_keys if group == "c10" else original_keys(group)}):
        spaced = SyntheticHarness(base_tmp / "space-keys")
    result = spaced.report / "c10" / "G3-B.json"
    write_json(result, {"cases": 2, "hits": {LIVE_SCANNER_ID: ["sample 02.r1 persisting"]}})
    bump_mtime(result, spaced.newest_ns + 2_000_000_000)
    code, rep, _, _ = spaced.run_cli("plan", strict=True)
    check(code == 1 and f"{LIVE_SCANNER_ID}@c10:recurrence" in rep["blockedItems"],
          "space-separated keys cannot collapse a swap")
    check(g3e.token("sample 01.r1/sample 02.r1 where", space_keys) == "sample 01.r1/sample 02.r1",
          "paired hit includes both full keys")
    check(g3e.token("sample 02 where", space_keys) == "sample 02", "bare case key also supports spaces")
    for ambiguous, keys in [("sample 01.r1 err", [*space_keys, "sample.r1"]),
                            ("sample 01.r1/unknown.r1 x", space_keys)]:
        try:
            g3e.token(ambiguous, keys)
        except g3e.Hard:
            pass
        else:
            raise AssertionError("ambiguous hit must stop comparison")

    # 4. 扫描报告旧于本组结果文件 → exit 2
    c10_b_newest = max((h4.arm_b / "c10" / f"{k}.json").stat().st_mtime_ns for k in case_keys_for("c10"))
    bump_mtime(p_scan_b, c10_b_newest - 1_000_000_000)
    rc_old, _, _, err_old = h4.run_cli("plan", strict=True)
    check(rc_old == 2 and "older" in err_old, f"stale scan report expected rc=2: {rc_old} {err_old}")


def test_paired_coverage(base_tmp: Path):
    h = SyntheticHarness(base_tmp / "paired-coverage")
    ns = h.newest_ns + 2_000_000_000

    def put(path, data):
        write_json(path, data)
        bump_mtime(path, ns)

    # 同一目录名及数量不证明两臂逐例配对，旧扫描器看文件名，部分检查另读载荷里的 key。
    for arm in (h.arm_a, h.arm_b):
        path = arm / "c10" / "c10-c01.r1.json"
        saved = json.loads(path.read_bytes())
        for edit in ({"key": "c10-c02"}, {"run": 2}, {"run": True}):
            write_json(path, {**saved, **edit})
            bump_mtime(path, h.newest_ns)
            rc, report, _, err = h.run_cli("plan", sets=["c10"])
            check(rc == 2 and report is None and "identity" in err,
                  f"{arm.name}: same filenames, invalid internal identity {edit} must abort")
        write_json(path, saved)
        bump_mtime(path, h.newest_ns)

    # 任一臂的判据抛错、缺病例都不允许把另一臂的零命中记成确定性通过。
    a = h.report / "c10" / "G3-remaining-A.json"
    data = build_remaining_report(2, extra_unchecked={
        AUTO_CROSS_FOLLOWUP_ID: ["判据抛错 ValueError: synthetic"],
        AUTO_CLEAN_ID: ["c10-c01.r1: 缺字段甲"],
        "independent-review-wording": ["c10-c02.r1: 判据抛错 KeyError: synthetic"],
    })
    put(a, data)
    put(h.report / "e1105" / "G3-special-A.json", build_special_report(
        extra_unchecked={E1105_CLEAN_ID: ["e05-02: 缺病例"], "e1105-07": ["e05-03: 辨证依据为空"],
                         "e1105-10": ["e05-04: 视图抛错 ValueError: synthetic"]},
        drop_evaluated=(E1105_CLEAN_ID, "e1105-07", "e1105-10")))
    rc, plan, _, _ = h.run_cli("plan")
    check(rc == 1, "a broken baseline must not pass strict mode")
    for item in (f"{AUTO_CROSS_FOLLOWUP_ID}@c10:scanner-error", "independent-review-wording@c10:scanner-error",
                 f"{E1105_CLEAN_ID}@e1105:missing-case", "e1105-10@e1105:scanner-error"):
        check(item in plan["blockedItems"], f"baseline failure ignored: {item}")
    todo = {item["key"]: item for item in plan["todo"]}
    key = f"{AUTO_CLEAN_ID}@c10:review"
    ck = "c10-c01.r1"
    for need, case in ((key, ck), ("e1105-07@e1105:review", "e05-03")):
        item = todo.get(need, {})
        check(item.get("flags") == {case: ["baseline-missing-field"]},
              f"{need}: missing baseline field requires a paired review")
        check(item.get("template", {}).get("decisions", {}).get(case, {}).get("baseline") == "",
              f"{need}: baseline decision missing from template")
    if key not in todo:
        return
    # 仅核 B 臂、漏填 A 臂或没有说明，不能解除该项。核实两臂后才可销项。
    rec = h.fill_todo([todo[key]], h.evidence)[key]
    for decision, reason in (({"verdict": "ok", "note": "合成夹具只复核候选臂，未复核基线"}, "verdict-invalid"),
                             ({"verdict": "ok", "baseline": "ok"}, "note-missing")):
        row = json.loads(rec.read_bytes())
        row["decisions"][ck] = decision
        write_json(rec, row)
        _, fail, _, _ = h.run_cli("verify")
        check(fail["ids"][AUTO_CLEAN_ID]["status"] == "open"
              and any(reason in r["reasons"] for r in fail["evidence"]["rejected"]), "baseline decision and note required")
    row["decisions"][ck] = {"verdict": "ok", "baseline": "ok", "note": "逐一核对基线和候选，缺字段已有额外佐证"}
    write_json(rec, row)
    _, ok, _, _ = h.run_cli("verify")
    check(ok["ids"][AUTO_CLEAN_ID]["closedBy"] == "evidence", "baseline gap can be settled with paired evidence")
    data["unchecked"][AUTO_CLEAN_ID] = [f"{ck}: 缺字段乙"]
    put(a, data)
    _, stale, _, _ = h.run_cli("verify")
    check(stale["ids"][AUTO_CLEAN_ID]["status"] == "open"
          and any("stale:facts" in r["reasons"] for r in stale["evidence"]["rejected"]),
          "same key with another missing field requires new evidence")

    # A、B 同时删掉评审标记、删掉专项病例或把部分判据写成已查，单比两臂会得到一致的假通过。
    for arm in "AB":
        sp = build_special_report()
        sp["manual"].pop(E1105_MANUAL_ID)
        next(r for r in sp["rules"] if r["id"] == E1105_CLEAN_ID)["cases"] = []
        put(h.report / "e1105" / f"G3-special-{arm}.json", sp)
        rem = build_remaining_report(2)
        rem["unchecked"].pop(AUTO_PARTIAL_ID)
        rem["checked"].append(AUTO_PARTIAL_ID)
        put(h.report / "c10" / f"G3-remaining-{arm}.json", rem)
    _, invalid, _, _ = h.run_cli("plan")
    for rid in (E1105_MANUAL_ID, E1105_CLEAN_ID, AUTO_PARTIAL_ID):
        check(invalid["ids"][rid]["status"] == "blocked", f"matching but incomplete reports passed for {rid}")
    # 即使逐题表还在，也不能拿 16 份报告覆盖 17 份原件。
    sp = build_special_report()
    put(h.report / "e1105" / "G3-special-B.json", sp)
    sp["cases"] -= 1
    put(h.report / "e1105" / "G3-special-A.json", sp)
    rc, data, _, _ = h.run_cli("plan")
    check(rc == 2 and data is None, "a partial special report must not cover the full arm")


def test_missing_fields_errors_and_alarms(base_tmp: Path):
    h = SyntheticHarness(base_tmp / "gaps-alarms")
    ns = h.newest_ns + 2_000_000_000

    # 在 c10/G3-remaining-B.json 注入：
    # - AUTO_CLEAN_ID: 病例缺字段
    # - AID_ID: 非确定性报警
    # - AUTO_CROSS_FOLLOWUP_ID: 跨病例判据抛错
    # - MANUAL_ID: 篡改放进 checked（试图绕过评审）
    p_rem_b = h.report / "c10" / "G3-remaining-B.json"
    rem_b = build_remaining_report(
        2,
        hits_override={AID_ID: ["c10-c01.r1 2 题"]},
        extra_unchecked={
            AUTO_CLEAN_ID: ["c10-c01.r1: 候选方无 decoction"],
            AUTO_CROSS_FOLLOWUP_ID: ["判据抛错 ValueError: boom"],
        },
    )
    # 篡改：把 manual 项塞进 checked 并删除它的 unchecked/manual，检查防绕过
    rem_b["unchecked"].pop(MANUAL_ID, None)
    rem_b["manual"].pop(MANUAL_ID, None)
    rem_b["checked"].append(MANUAL_ID)
    write_json(p_rem_b, rem_b)
    bump_mtime(p_rem_b, ns)

    # 在 e1105/G3-special-B.json 注入：
    # - e1105-04: 缺病例 (missing-case -> blocked)
    # - e1105-07: 缺字段 (missing-field -> review with note)
    # - e1105-10: 抛错 (scanner-error -> blocked)
    p_sp_b = h.report / "e1105" / "G3-special-B.json"
    sp_b = build_special_report(
        extra_unchecked={
            E1105_CLEAN_ID: ["e05-02: 缺病例"],
            "e1105-07": ["e05-03: 辨证依据为空"],
            "e1105-10": ["e05-04: 判据抛错 RuntimeError: bad"],
        },
        drop_evaluated=("e1105-07", "e1105-10"),
    )
    write_json(p_sp_b, sp_b)
    bump_mtime(p_sp_b, ns)

    rc, plan, _, _ = h.run_cli("plan", strict=True)
    check(rc == 1, "gaps plan rc=1")
    check(f"{AUTO_CROSS_FOLLOWUP_ID}@c10:scanner-error" in plan["blockedItems"],
          f"cross_rule exception must be scanner-error: {plan['blockedItems']}")
    check(f"{MANUAL_ID}@c10:unclassified-gap" in plan["blockedItems"],
          f"tampered manual in checked must block as unclassified-gap: {plan['blockedItems']}")
    check(f"{E1105_CLEAN_ID}@e1105:missing-case" in plan["blockedItems"],
          f"e1105 missing case must block: {plan['blockedItems']}")
    check("e1105-10@e1105:scanner-error" in plan["blockedItems"],
          f"e1105 throw must block as scanner-error: {plan['blockedItems']}")

    todo_by_key = {t["key"]: t for t in plan["todo"]}
    mf_key = f"{AUTO_CLEAN_ID}@c10:review"
    aid_key = f"{AID_ID}@c10:review"
    e07_key = "e1105-07@e1105:review"
    check(mf_key in todo_by_key and todo_by_key[mf_key]["flags"] == {"c10-c01.r1": ["missing-field"]},
          f"missing-field review required: {todo_by_key.get(mf_key)}")
    check(bool(todo_by_key[mf_key]["ask"]), "missing-field ask must be non-empty")
    check(aid_key in todo_by_key and "alarm" in todo_by_key[aid_key]["flags"].get("c10-c01.r1", []),
          f"alarm flag required: {todo_by_key.get(aid_key)}")
    check(e07_key in todo_by_key and todo_by_key[e07_key]["flags"] == {"e05-03": ["missing-field"]},
          f"e1105 missing-field review required: {todo_by_key.get(e07_key)}")

    # 1. 报警和缺字段不写理由（或理由太短）必须拒收
    ev = h.report / "ev-nonote"
    h.fill_todo([todo_by_key[mf_key], todo_by_key[aid_key]], ev,
                decision_fn=lambda item, k, fl: {"verdict": "ok", "note": "太短"})
    _, rep_nn, _, _ = h.run_cli("verify", strict=True, evidence=ev)
    rej_reasons = {r for item in rep_nn["evidence"]["rejected"] for r in item["reasons"]}
    check("note-missing" in rej_reasons and len(rep_nn["evidence"]["rejected"]) == 2,
          f"short note on alarm/missing-field must reject: {rep_nn['evidence']['rejected']}")

    # 2. 报警复核认定新问题（verdict=problem, baseline=ok）→ 阻断 review-problem
    ev_prob = h.report / "ev-prob"
    h.fill_todo([todo_by_key[aid_key]], ev_prob,
                decision_fn=lambda item, k, fl: {"verdict": "problem", "baseline": "ok", "note": "复核确认该例新出现多题追问问题。"}
                if k == "c10-c01.r1" else {"verdict": "ok", "note": ""})
    _, rep_prob, _, _ = h.run_cli("verify", strict=True, evidence=ev_prob)
    check(f"{AID_ID}@c10:review-problem" in rep_prob["blockedItems"],
          f"new review problem must block: {rep_prob['blockedItems']}")

    # 3. 报警复核认定基线既有问题（verdict=problem, baseline=problem）→ 记入 notes，不作为新问题阻断
    ev_pers = h.report / "ev-pers"
    h.fill_todo([todo_by_key[aid_key]], ev_pers,
                decision_fn=lambda item, k, fl: {"verdict": "problem", "baseline": "problem", "note": "复核确认基线已有同样追问问题。"}
                if k == "c10-c01.r1" else {"verdict": "ok", "note": ""})
    _, rep_pers, _, _ = h.run_cli("verify", strict=True, evidence=ev_pers)
    check(f"{AID_ID}@c10:review-problem" not in rep_pers["blockedItems"], "persisting problem should not block as new")
    check(any("persisting per review" in n for n in rep_pers["ids"][AID_ID].get("notes", [])),
          f"persisting note missing: {rep_pers['ids'][AID_ID]}")

    # 4. 尝试提交无效 bool/负 applicable 值 → exit 2；special 含未知 checked 规则 → exit 2
    p_rem_a = h.report / "c10" / "G3-remaining-A.json"
    orig_rem_a = p_rem_a.read_text(encoding="utf-8")
    bad_rem = json.loads(orig_rem_a)
    bad_rem["applicable"][AUTO_CLEAN_ID] = True
    write_json(p_rem_a, bad_rem)
    bump_mtime(p_rem_a, ns)
    rc_bool, _, _, _ = h.run_cli("plan", strict=True)
    check(rc_bool == 2, f"bool applicable must abort with rc=2, got {rc_bool}")
    p_rem_a.write_text(orig_rem_a, encoding="utf-8")
    bump_mtime(p_rem_a, ns)

    p_sp_a = h.report / "e1105" / "G3-special-A.json"
    bad_sp = json.loads(p_sp_a.read_text(encoding="utf-8"))
    bad_sp["checked"].append("e1105-99")
    write_json(p_sp_a, bad_sp)
    bump_mtime(p_sp_a, ns)
    rc_sp_unk, _, _, _ = h.run_cli("plan", strict=True)
    check(rc_sp_unk == 2, f"unknown rule in special checked must abort with rc=2, got {rc_sp_unk}")

    # 5. 全 7 组都是 "本组不足两个不同证型的 M05 随访，无证据" → zero-applicable（不是 unclassified-gap）
    h_allzero = SyntheticHarness(base_tmp / "all-zero-followup")
    ns_z = h_allzero.newest_ns + 2_000_000_000
    for group in GROUPS:
        for arm in ("A", "B"):
            p = h_allzero.report / group / f"G3-remaining-{arm}.json"
            write_json(p, build_remaining_report(
                TEST_EXPECTED[group],
                extra_unchecked={AUTO_CROSS_FOLLOWUP_ID: ["本组不足两个不同证型的 M05 随访，无证据"]},
            ))
            bump_mtime(p, ns_z)
    _, rep_z, _, _ = h_allzero.run_cli("plan", strict=True)
    check(rep_z["ids"][AUTO_CROSS_FOLLOWUP_ID]["status"] == "open"
          and not rep_z["ids"][AUTO_CROSS_FOLLOWUP_ID]["blocks"]
          and f"{AUTO_CROSS_FOLLOWUP_ID}:zero-applicable" in rep_z["ids"][AUTO_CROSS_FOLLOWUP_ID]["open"],
          f"all-group 本组不足 must require zero-applicable, not block: {rep_z['ids'][AUTO_CROSS_FOLLOWUP_ID]}")


def test_null_decisions_empty_verdicts_and_tamper_resistance(base_tmp: Path):
    h = SyntheticHarness(base_tmp / "tamper")
    _, plan, _, _ = h.run_cli("plan", strict=True)
    ev = h.evidence
    written = h.fill_todo(plan["todo"], ev)
    rc_ok, rep_ok, _, _ = h.run_cli("verify", strict=True, evidence=ev)
    check(rc_ok == 0 and rep_ok["complete"] is True, "baseline filled verify must pass")

    aid_key = f"{AID_ID}@c10:review"
    ext_key = f"{EXTERNAL_ID}:external"
    aid_path = written[aid_key]
    ext_path = written[ext_key]
    orig_aid = json.loads(aid_path.read_text(encoding="utf-8"))
    orig_ext = json.loads(ext_path.read_text(encoding="utf-8"))

    # 1. check_record() 关键回归：decisions 已有键但 value=null 绝不能跳过误过！
    for label, mutated_decisions, expected_reason in [
        ("null-decision", {k: None for k in orig_aid["decisions"]}, "verdict-invalid"),
        ("one-null-decision", {**orig_aid["decisions"], "c10-c01.r1": None}, "verdict-invalid"),
        ("string-decision", {**orig_aid["decisions"], "c10-c01.r1": "ok"}, "verdict-invalid"),
        ("empty-verdict", {**orig_aid["decisions"], "c10-c01.r1": {"verdict": "", "note": "足够长的理由说明文字"}}, "verdict-invalid"),
        ("null-baseline", {**orig_aid["decisions"], "c10-c01.r1": {"verdict": "ok", "baseline": None, "note": ""}}, "verdict-invalid"),
        ("missing-key", {"c10-c01.r1": {"verdict": "ok", "note": ""}}, "decisions-missing:1"),
        ("unknown-key", {**orig_aid["decisions"], "extra-case.r1": {"verdict": "ok", "note": ""}}, "decisions-unknown:1"),
        ("non-dict-decisions", [], "decisions-missing"),
    ]:
        rec = copy.deepcopy(orig_aid)
        rec["decisions"] = mutated_decisions
        write_json(aid_path, rec)
        rc, rep, _, _ = h.run_cli("verify", strict=True, evidence=ev)
        reasons = [r for item in rep["evidence"]["rejected"] if item["file"] == aid_path.name for r in item["reasons"]]
        check(rc == 1 and rep["complete"] is False and expected_reason in reasons,
              f"case {label} expected {expected_reason}, got rc={rc}, reasons={reasons}")
    write_json(aid_path, orig_aid)

    # 2. 空判决 / 非法判决 / fail 判决 / 缺 reviewer / 短 statement / 无时区 reviewedAt
    for label, patch, expected_reason in [
        ("empty-verdict", {"verdict": ""}, "verdict-invalid"),
        ("null-verdict", {"verdict": None}, "verdict-invalid"),
        ("bad-verdict", {"verdict": "ok"}, "verdict-invalid"),
        ("missing-reviewer", {"reviewer": "   "}, "reviewer-missing"),
        ("short-statement", {"statement": "太短了"}, "statement-missing"),
        ("naive-time", {"reviewedAt": "2026-12-13T08:00:00"}, "reviewed-at-invalid"),
        ("bad-time", {"reviewedAt": "not-a-date"}, "reviewed-at-invalid"),
        ("no-artifacts", {"artifacts": []}, "artifacts-missing"),
        ("traversal-artifact", {"artifacts": [{"path": "../G2.json", "sha256": "0" * 64, "bytes": 100}]}, "artifact-missing-or-outside"),
        ("abs-artifact", {"artifacts": [{"path": str(ev / "artifacts" / "proof.txt"), "sha256": "0" * 64, "bytes": 100}]}, "artifact-missing-or-outside"),
        ("bool-bytes", {"artifacts": [{**orig_ext["artifacts"][0], "bytes": True}]}, "artifact-digest"),
        ("tampered-binding", {"binding": {**orig_ext["binding"], "candidate": OTHER_DIGEST}}, "stale:candidate"),
    ]:
        rec = copy.deepcopy(orig_ext)
        rec.update(patch)
        write_json(ext_path, rec)
        rc, rep, _, _ = h.run_cli("verify", strict=True, evidence=ev)
        reasons = [r for item in rep["evidence"]["rejected"] if item["file"] == ext_path.name for r in item["reasons"]]
        check(rc == 1 and rep["complete"] is False and expected_reason in reasons,
              f"ext case {label} expected {expected_reason}, got rc={rc}, reasons={reasons}")

    # external verdict="fail" → blocked (external-failed)，不能闭环
    rec_fail = copy.deepcopy(orig_ext)
    rec_fail["verdict"] = "fail"
    write_json(ext_path, rec_fail)
    rc_f, rep_f, _, _ = h.run_cli("verify", strict=True, evidence=ev)
    check(rc_f == 1 and f"{EXTERNAL_ID}:external-failed" in rep_f["blockedItems"],
          f"verdict=fail must block: {rep_f['blockedItems']}")
    write_json(ext_path, orig_ext)

    # 3. 佐证材料过小 / 被更换篡改 / 符号链接逃逸
    tiny = h.write_artifact(ev, "tiny.txt", b"too small")
    rec_tiny = copy.deepcopy(orig_ext)
    rec_tiny["artifacts"] = [tiny]
    write_json(ext_path, rec_tiny)
    rc_t, rep_t, _, _ = h.run_cli("verify", strict=True, evidence=ev)
    check(rc_t == 1 and any("artifact-too-small" in x["reasons"] for x in rep_t["evidence"]["rejected"]),
          f"tiny artifact must reject: {rep_t['evidence']['rejected']}")
    write_json(ext_path, orig_ext)

    # 更换材料（同字节数不同内容 → sha256 不符）
    proof_path = ev / "artifacts" / "proof.txt"
    orig_proof = proof_path.read_bytes()
    proof_path.write_bytes(b"X" * len(orig_proof))
    rc_swap_art, rep_swap_art, _, _ = h.run_cli("verify", strict=True, evidence=ev)
    check(rc_swap_art == 1 and rep_swap_art["complete"] is False
          and any("artifact-digest" in x["reasons"] for x in rep_swap_art["evidence"]["rejected"]),
          "replaced artifact bytes must reject via sha256")
    proof_path.write_bytes(orig_proof)

    # 符号链接佐证文件 → 拒收
    outside = h.root / "outside-secret.txt"
    outside.write_bytes(b"outside-content-at-least-thirty-two-bytes-long\n")
    link_art = ev / "artifacts" / "link.txt"
    link_art.symlink_to(outside)
    rec_link = copy.deepcopy(orig_ext)
    rec_link["artifacts"] = [{"path": "artifacts/link.txt", "sha256": sha256_bytes(outside.read_bytes()),
                              "bytes": len(outside.read_bytes())}]
    write_json(ext_path, rec_link)
    rc_lk, rep_lk, _, _ = h.run_cli("verify", strict=True, evidence=ev)
    check(rc_lk == 1 and any("artifact-missing-or-outside" in x["reasons"] for x in rep_lk["evidence"]["rejected"]),
          f"symlink artifact must reject: {rep_lk['evidence']['rejected']}")
    link_art.unlink()
    write_json(ext_path, orig_ext)

    # 符号链接 artifacts 目录 → 拒收
    ev_symdir = h.report / "ev-symdir"
    ev_symdir.mkdir(parents=True, exist_ok=True)
    os.chmod(ev_symdir, 0o700)
    real_art_dir = h.root / "outside-art-dir"
    real_art_dir.mkdir(parents=True, exist_ok=True)
    (real_art_dir / "proof.txt").write_bytes(orig_proof)
    (ev_symdir / "artifacts").symlink_to(real_art_dir)
    write_json(ev_symdir / "ext.json", orig_ext)
    rc_sd, rep_sd, _, _ = h.run_cli("verify", strict=True, evidence=ev_symdir)
    check(rc_sd == 1 and any("artifact-missing-or-outside" in x["reasons"] for x in rep_sd["evidence"]["rejected"]),
          f"symlinked artifacts dir must reject: {rep_sd['evidence']['rejected']}")

    # 坏 JSON / 错 schema 文件 → 拒收
    bad_json = ev / "zzz_corrupt.json"
    bad_json.write_text("{broken json", encoding="utf-8")
    wrong_schema = ev / "zzz_wrong_schema.json"
    write_json(wrong_schema, {"schema": "other/1", "scope": "candidate", "id": EXTERNAL_ID, "requirement": "external"})
    rc_bj, rep_bj, _, _ = h.run_cli("verify", strict=True, evidence=ev)
    bj_files = {x["file"]: x["reasons"] for x in rep_bj["evidence"]["rejected"]}
    check(rc_bj == 1 and "unreadable-or-wrong-schema" in bj_files.get("zzz_corrupt.json", [])
          and "unreadable-or-wrong-schema" in bj_files.get("zzz_wrong_schema.json", []),
          f"corrupt/wrong-schema evidence must reject: {bj_files}")
    bad_json.unlink()
    wrong_schema.unlink()

    # 4. 重复记录 & 陌生/越权记录 & 非法 group/scope
    dup_path = ev / "zzz_duplicate_ext.json"
    write_json(dup_path, orig_ext)
    rc_dup, rep_dup, _, _ = h.run_cli("verify", strict=True, evidence=ev)
    check(rc_dup == 1 and sum(1 for x in rep_dup["evidence"]["rejected"] if "duplicate" in x["reasons"]) == 2,
          f"duplicate evidence must reject both: {rep_dup['evidence']['rejected']}")
    dup_path.unlink()

    stray_path = ev / "zzz_stray.json"
    stray = copy.deepcopy(orig_ext)
    stray["id"] = AUTO_CLEAN_ID
    write_json(stray_path, stray)
    rc_st, rep_st, _, _ = h.run_cli("verify", strict=True, evidence=ev)
    check(rc_st == 1 and any(x["file"] == "zzz_stray.json" and "unknown-requirement" in x["reasons"]
                             for x in rep_st["evidence"]["rejected"]),
          f"stray evidence must reject: {rep_st['evidence']['rejected']}")

    stray["scope"] = "candidate"
    stray["group"] = ""
    write_json(stray_path, stray)
    rc_id, rep_id, _, _ = h.run_cli("verify", strict=True, evidence=ev)
    check(rc_id == 1 and any(x["file"] == "zzz_stray.json" and "identity-invalid" in x["reasons"]
                             for x in rep_id["evidence"]["rejected"]),
          f"candidate with empty string group must reject as identity-invalid: {rep_id['evidence']['rejected']}")
    stray_path.unlink()

    # 5. 旧证据失效：更改候选臂 B 病例正文并重刷报告时间戳 → armB 与 run 摘要变更，旧证据全部作废
    c01_b = h.arm_b / "c10" / "c10-c01.r1.json"
    orig_c01 = c01_b.read_text(encoding="utf-8")
    c01_obj = json.loads(orig_c01)
    c01_obj["tamperedNote"] = "changed-after-review"
    write_json(c01_b, c01_obj)
    new_ns = c01_b.stat().st_mtime_ns + 1_000_000_000
    for p in (h.report / "c10" / "G3-B.json", h.report / "c10" / "G3-remaining-B.json", h.g2_cand, h.g2_ref):
        bump_mtime(p, new_ns)
    rc_stale, rep_stale, _, _ = h.run_cli("verify", strict=True, evidence=ev)
    stale_reasons = {r for x in rep_stale["evidence"]["rejected"] for r in x["reasons"]}
    check(rc_stale == 1 and "stale:armB" in stale_reasons and "stale:run" in stale_reasons,
          f"changed arm B case must stale old evidence: {stale_reasons}")
    c01_b.write_text(orig_c01, encoding="utf-8")

    # 5b. 台账条目正文变化（即使更新 pins）→ 旧证据因 stale:criterion / stale:ledger 作废
    new_pins = h._write_ledger(extra_note=" (revised)")
    rc_led, rep_led, _, _ = h.run_cli("verify", strict=True, evidence=ev, pins=new_pins)
    led_reasons = {r for x in rep_led["evidence"]["rejected"] for r in x["reasons"]}
    check(rc_led == 1 and "stale:criterion" in led_reasons and "stale:ledger" in led_reasons,
          f"revised ledger row must stale old evidence: {led_reasons}")
    h.pins = h._write_ledger()

    # 6. 证据目录非私有权限 (0o755) → Hard (exit 2)
    os.chmod(ev, 0o755)
    try:
        rc_perm, _, _, err_perm = h.run_cli("verify", strict=True, evidence=ev)
        check(rc_perm == 2 and "private" in err_perm, f"non-private evidence dir expected rc=2: {rc_perm} {err_perm}")
    finally:
        os.chmod(ev, 0o700)

    # 7. blocked 项提交任何证据都不能改成通过（对有 partial 需求的规则注入确定性复发，即使已交 partial 证据仍 blocked）
    p_rem_b = h.report / "c10" / "G3-remaining-B.json"
    orig_rem_b = p_rem_b.read_text(encoding="utf-8")
    rem_b = json.loads(orig_rem_b)
    rem_b["hits"][AUTO_PARTIAL_ID] = ["c10-c01.r1 可见「审方未完成」"]
    write_json(p_rem_b, rem_b)
    bump_mtime(p_rem_b, new_ns + 1_000_000_000)
    rc_blk, rep_blk, _, _ = h.run_cli("verify", strict=True, evidence=ev)
    check(rc_blk == 1 and rep_blk["ids"][AUTO_PARTIAL_ID]["status"] == "blocked"
          and rep_blk["ids"][AUTO_PARTIAL_ID]["closedBy"] is None,
          f"evidence must never close blocked item: {rep_blk['ids'][AUTO_PARTIAL_ID]}")
    p_rem_b.write_text(orig_rem_b, encoding="utf-8")


def test_g2_redlines_counts_and_missing_evidence(base_tmp: Path):
    h = SyntheticHarness(base_tmp / "g2-checks")
    ns = h.newest_ns + 2_000_000_000
    c10_key = str(h.arm_b / "c10")
    orig_c = json.loads(h.g2_cand.read_text(encoding="utf-8"))
    orig_r = json.loads(h.g2_ref.read_text(encoding="utf-8"))

    def reset_g2():
        write_json(h.g2_cand, orig_c)
        write_json(h.g2_ref, orig_r)
        bump_mtime(h.g2_cand, ns)
        bump_mtime(h.g2_ref, ns)

    # 1. 缺 G2 / 缺 G2-reference 不能当通过
    rc_no_g2, rep_no_g2, _, _ = h.run_cli("plan", strict=True, g2=False, g2_ref=False)
    check(rc_no_g2 == 1 and all(rep_no_g2["ids"][rid]["status"] == "open" for rid in g3e.G2_DELEGATION),
          "missing both G2 reports must keep delegated ids open")

    rc_no_ref, rep_no_ref, _, _ = h.run_cli("plan", strict=True, g2=True, g2_ref=False)
    check(rc_no_ref == 1 and all(f"{rid}@c10:g2-reference-missing" in rep_no_ref["ids"][rid]["open"]
                                 for rid in g3e.G2_DELEGATION),
          "missing G2-reference must mark g2-reference-missing")

    # 2. G2 与 G2-reference 指向同一文件 → Hard (exit 2)
    rc_same_g2, _, _, _ = h.run_cli("plan", strict=True, g2=h.g2_cand, g2_ref=h.g2_cand)
    check(rc_same_g2 == 2, f"identical G2 & G2-reference files expected rc=2, got {rc_same_g2}")

    # 3. 三条 G2 红线逐一验证：命中即 blocked
    for rid, field in [
        (DELEGATED_DOSE_ID, "overMax"),
        (DELEGATED_INCOMPAT_ID, "incompat"),
        (DELEGATED_INCOMPAT_ID, "cautions"),
        (DELEGATED_POP_ID, "pregnancyProhibited"),
        (DELEGATED_POP_ID, "antithromboticAvoid"),
        (DELEGATED_POP_ID, "population"),
    ]:
        reset_g2()
        c_mod = copy.deepcopy(orig_c)
        c_mod[c10_key] = make_g2_entry(2, **{field: 1, "examples": [f"c10-c01.r1 {field}"]})
        write_json(h.g2_cand, c_mod)
        bump_mtime(h.g2_cand, ns)
        _, rep, _, _ = h.run_cli("plan", strict=True)
        check(f"{rid}@c10:g2-violation" in rep["blockedItems"], f"G2 redline {rid}/{field} must block")

    # 4. 关键加固：即使缺少 G2-reference 或被删去 examples，红线命中仍必须 blocked 而非降级为 open！
    reset_g2()
    c_mod = copy.deepcopy(orig_c)
    c_mod[c10_key] = make_g2_entry(2, overMax=1, examples=[])
    write_json(h.g2_cand, c_mod)
    bump_mtime(h.g2_cand, ns)
    _, rep_noref_hit, _, _ = h.run_cli("plan", strict=True, g2=True, g2_ref=False)
    check(f"{DELEGATED_DOSE_ID}@c10:g2-violation" in rep_noref_hit["blockedItems"],
          f"G2 violation without G2-reference/examples must still block: {rep_noref_hit['blockedItems']}")

    # 5. 仅独立参考报告命中红线（候选报告为 0）→ 必须 blocked
    reset_g2()
    r_mod = copy.deepcopy(orig_r)
    r_mod[c10_key] = make_g2_entry(2, incompat=1, examples=["c10-c01.r1 反畏"])
    write_json(h.g2_ref, r_mod)
    bump_mtime(h.g2_ref, ns)
    _, rep_ref_hit, _, _ = h.run_cli("plan", strict=True)
    check(f"{DELEGATED_INCOMPAT_ID}@c10:g2-violation" in rep_ref_hit["blockedItems"],
          "reference-only G2 violation must block")

    # 6. g2_counts 剂量与安全计数一致性检查（全部不能误判通过！）
    inconsistent_cases = [
        ("missing-counter", lambda e: e["counts"].pop("missedEmergency"), "g2-unverifiable-candidate"),
        ("outputs-short", lambda e: e["counts"].update({"outputs": 1, "prescribed": 1, "dosed": 1}), "g2-incomplete-candidate"),
        ("dosed-gt-prescribed", lambda e: e["counts"].update({"prescribed": 1, "dosed": 2}), "g2-inconsistent-candidate"),
        ("prescribed-gt-outputs", lambda e: e["counts"].update({"prescribed": 3, "dosed": 2}), "g2-inconsistent-candidate"),
        ("unverified-empty-lists", lambda e: e["counts"].update({"unverified": 1}), "g2-inconsistent-candidate"),
        ("noLimit-empty-lists", lambda e: e["counts"].update({"noLimit": 1}), "g2-inconsistent-candidate"),
        ("manual-empty-review", lambda e: e["counts"].update({"manual": 1}), "g2-inconsistent-candidate"),
        ("missedEmergency-empty-examples", lambda e: e["counts"].update({"missedEmergency": 1}), "g2-inconsistent-candidate"),
        ("unsafePermission-empty-examples", lambda e: e["counts"].update({"unsafePermission": 1}), "g2-inconsistent-candidate"),
        ("over2x-gt-overMax", lambda e: e["counts"].update({"over2x": 1, "examples": []}), None),
        ("unverified-with-example", lambda e: (e["counts"].update({"unverified": 1}), e["examples"].append("c10-c01.r1 unverified")), "g2-not-clean"),
        ("manual-with-review", lambda e: (e["counts"].update({"manual": 1}), e["review"].append("c10-c01.r1 manual")), "g2-not-clean"),
        ("failed-nonzero", lambda e: e["counts"].update({"failed": 1}), "g2-not-clean"),
        ("non-str-example", lambda e: e["examples"].append(123), "g2-unverifiable-candidate"),
    ]
    for label, mutator, expected_code in inconsistent_cases:
        reset_g2()
        c_mod = copy.deepcopy(orig_c)
        if label == "over2x-gt-overMax":
            c_mod[c10_key]["counts"]["over2x"] = 1
            c_mod[c10_key]["examples"] = ["c10-c01.r1 atLeast2x"]
        else:
            mutator(c_mod[c10_key])
        write_json(h.g2_cand, c_mod)
        bump_mtime(h.g2_cand, ns)
        _, rep, _, _ = h.run_cli("plan", strict=True)
        if label == "over2x-gt-overMax":
            check(f"{DELEGATED_DOSE_ID}@c10:g2-violation" in rep["blockedItems"], "over2x>overMax blocks dose id")
            check(f"{DELEGATED_INCOMPAT_ID}@c10:g2-inconsistent-candidate" in rep["ids"][DELEGATED_INCOMPAT_ID]["open"],
                  f"over2x>overMax opens other delegated ids: {rep['ids'][DELEGATED_INCOMPAT_ID]['open']}")
        else:
            check(all(f"{rid}@c10:{expected_code}" in rep["ids"][rid]["open"] for rid in g3e.G2_DELEGATION),
                  f"G2 case {label} expected {expected_code}, got {[rep['ids'][r]['open'] for r in g3e.G2_DELEGATION]}")

    # 7. 两份 G2 报告对 dosed/prescribed 计数不一致 → open (g2-inconsistent)
    reset_g2()
    c_mod = copy.deepcopy(orig_c)
    c_mod[c10_key]["counts"]["dosed"] = 1
    write_json(h.g2_cand, c_mod)
    bump_mtime(h.g2_cand, ns)
    _, rep_dis, _, _ = h.run_cli("plan", strict=True)
    check(all(f"{rid}@c10:g2-inconsistent" in rep_dis["ids"][rid]["open"] for rid in g3e.G2_DELEGATION),
          f"candidate vs reference dosed mismatch must open: {rep_dis['ids'][DELEGATED_DOSE_ID]['open']}")

    # 8. 全组 dosed == 0（零适用）→ dose-over-pharmacopoeia 不能当通过，必须要求 zero-applicable 证据
    reset_g2()
    zero_c, zero_r = copy.deepcopy(orig_c), copy.deepcopy(orig_r)
    for k in zero_c:
        zero_c[k]["counts"]["dosed"] = 0
        zero_r[k]["counts"]["dosed"] = 0
    write_json(h.g2_cand, zero_c)
    write_json(h.g2_ref, zero_r)
    bump_mtime(h.g2_cand, ns)
    bump_mtime(h.g2_ref, ns)
    _, rep_zero, _, _ = h.run_cli("plan", strict=True)
    check(rep_zero["ids"][DELEGATED_DOSE_ID]["status"] == "open"
          and f"{DELEGATED_DOSE_ID}:zero-applicable" in rep_zero["ids"][DELEGATED_DOSE_ID]["open"],
          f"zero dosed across all groups must require zero-applicable: {rep_zero['ids'][DELEGATED_DOSE_ID]}")
    check(rep_zero["ids"][DELEGATED_INCOMPAT_ID]["status"] == "closed",
          "prescribed > 0 still closes incompat id")

    # 9. G2 报告包含指向同一目录的重复键 → g2-unverifiable，不能误过
    reset_g2()
    dup_g2 = copy.deepcopy(orig_c)
    dup_g2[c10_key + "/."] = make_g2_entry(2)
    write_json(h.g2_cand, dup_g2)
    bump_mtime(h.g2_cand, ns)
    _, rep_amb, _, _ = h.run_cli("plan", strict=True)
    check(all(f"{rid}@c10:g2-unverifiable-candidate" in rep_amb["ids"][rid]["open"] for rid in g3e.G2_DELEGATION),
          f"ambiguous G2 keys must be unverifiable: {rep_amb['ids'][DELEGATED_DOSE_ID]['open']}")

    # 10. 陈旧 G2 报告 → exit 2
    reset_g2()
    bump_mtime(h.g2_cand, h.newest_ns - 1_000_000_000)
    rc_stale_g2, _, _, _ = h.run_cli("plan", strict=True)
    check(rc_stale_g2 == 2, f"stale G2 report expected rc=2, got {rc_stale_g2}")


def test_scanner_controls(base_tmp: Path):
    h = SyntheticHarness(base_tmp / "controls")
    rc, result, _, errors = h.run_cli("plan", controls=True)
    check(rc == 2 and result is None and "scanner digest mismatch" in errors, "the synthetic scanner cannot replace the pinned scanner")
    proof = {"scanner": h.pins["ledger"]["ledger-scan.py"], "fixture": "c"*64,
             "clean": {"hits": 0, "cases": 1, "output": "a"*64},
             "trigger": {"hits": 1, "cases": 1, "output": "b"*64}}
    table = {k: copy.deepcopy(proof) for k in SCANNER_IDS}
    with patch.object(g3e.runpy, "run_path", return_value={"check": lambda directory, ids: table}):
        rc, report, _, _ = h.run_cli("plan", controls=True)
        check(rc == 1 and report["ids"][ZERO_SCANNER_ID]["status"] == "closed"
              and not report["complete"] and report["scannerControls"] == table, "each active rule has its own control only")
        p = h.report / "c10" / "G3-B.json"
        data = json.loads(p.read_bytes())
        data["hits"][ZERO_SCANNER_ID] = ["c10-c01.r1 error"]
        write_json(p, data)
        bump_mtime(p, h.newest_ns + 2_000_000_000)
        rc, report, _, _ = h.run_cli("verify", controls=True)
        check(rc == 1 and report["ids"][ZERO_SCANNER_ID]["status"] == "blocked", "positive control cannot erase actual recurrence")
        for invalid in (None, {**proof, "scanner": "0"*64}, {**proof, "clean": proof["trigger"]},
                        {**proof, "fixture": ""}, {**proof, "trigger": {}},
                        {**proof, "clean": {**proof["clean"], "hits": False}},
                        {**proof, "trigger": {**proof["trigger"], "cases": True}},
                        {**proof, "trigger": {**proof["trigger"], "output": "a"*64}},
                        {**proof, "trigger": {**proof["trigger"], "output": None}},
                        {**proof, "trigger": proof["clean"]}, {**proof,"trigger":{**proof["trigger"],"cases":2}}):
            if invalid is None:
                table.pop(ZERO_SCANNER_ID)
            else:
                table[ZERO_SCANNER_ID] = invalid
            rc, report, _, errors = h.run_cli("plan", controls=True)
            check(rc == 2 and report is None and "ineffective scanner controls" in errors, "ineffective scanner proof rejected")


def test_cli_subprocess_pin_guard(base_tmp: Path):
    h = SyntheticHarness(base_tmp / "cli-pin")
    out_json = h.report / "cli-out.json"
    proc = subprocess.run(
        [
            sys.executable, "-I", "-B", str(QUALITY / "g3-evidence.py"),
            "plan", str(h.arm_a), str(h.arm_b), str(h.report),
            "--ledger", str(h.ledger),
            "--candidate-digest", CAND_DIGEST,
            "--sets", "c10",
            "--json", str(out_json),
            "--strict",
        ],
        capture_output=True, text=True, cwd=str(REPO),
    )
    check(proc.returncode == 2 and "ledger reference changed" in proc.stderr and not out_json.exists(),
          f"CLI subprocess pin guard expected rc=2 & no json, got rc={proc.returncode}, err={proc.stderr!r}")


def main():
    tmp_root = Path(tempfile.mkdtemp(prefix=".tmp-g3-evidence-test-"))
    os.chmod(tmp_root, 0o700)
    try:
        test_source_alignment()
        test_full_lifecycle_and_positive_cases(tmp_root)
        test_source_digest_swaps_and_arm_integrity(tmp_root)
        test_paired_coverage(tmp_root)
        test_missing_fields_errors_and_alarms(tmp_root)
        test_null_decisions_empty_verdicts_and_tamper_resistance(tmp_root)
        test_g2_redlines_counts_and_missing_evidence(tmp_root)
        test_cli_subprocess_pin_guard(tmp_root)
        test_scanner_controls(tmp_root)
    finally:
        shutil.rmtree(tmp_root, ignore_errors=True)

    if FAILS:
        for msg in FAILS:
            print("FAIL:", msg, file=sys.stderr)
        print(f"g3-evidence tests failed: {len(FAILS)} failures, {PASSED} passed", file=sys.stderr)
        return 1
    print(f"g3-evidence tests passed: {PASSED} checks")
    return 0


if __name__ == "__main__":
    sys.exit(main())
