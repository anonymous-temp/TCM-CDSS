"""在计费、配对与盲评复测中核对进程外的术语缓存。旧批次只能作诊断。"""
import re


def terms_evidence(row):
    # 缺少映射不代表没有读旧缓存，必须有驱动在装载业务代码前建立的新目录。
    measurement = row.get("measurement")
    if (not isinstance(measurement, dict) or measurement.get("terminologyCache") != "empty-v1"
            or not isinstance(measurement.get("processSession"), str)
            or not re.fullmatch("[a-f0-9]{32}", measurement["processSession"])):
        return False
    return restored_terms(row) == 0


def restored_terms(row):
    # 保守处理。即使属于同一进程内的二次读取，也要单列核实。
    stage = row.get("diagnose") or {}
    if not isinstance(stage, dict):
        return -1
    result = stage.get("structured") or {}
    if not isinstance(result, dict):
        return -1
    terms = result.get("terminologyMappings", [])
    if not isinstance(terms, list) or any(not isinstance(t, dict) or t.get("cache") not in ("hit", "miss") for t in terms):
        return -1
    return sum(t["cache"] == "hit" for t in terms)
