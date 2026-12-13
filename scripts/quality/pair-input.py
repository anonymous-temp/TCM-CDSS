"""两臂的输入核对。诊断模式只多保留一种可从 M02 原始输出复算的不可比记录。"""
import json


SKIP = [{"role": "user", "content": "本次未能确认，请继续现场评估"}]


def canonical(value):
    # 字段顺序无关，布尔值、数值、缺字段和显式 null 不混同。
    return json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":"))


def recorded_skip(row):
    q = row.get("question")
    state = row.get("input")
    if (row.get("followup") != "skip" or row.get("effectiveConversationRecorded") is not True
            or not isinstance(row.get("sourceConversation"), list)
            or not isinstance(state, dict) or not isinstance(q, dict) or q.get("status") != 200
            or q.get("errors") != [] or q.get("reuse") or q.get("ended") is False or q.get("error")):
        return False
    questions = q.get("questions")
    if q.get("decision") == "ask":
        return bool(isinstance(questions, list) and questions
                    and all(isinstance(item, dict) and isinstance(item.get("question"), str)
                            and item["question"].strip() for item in questions)
                    and state.get("conversation") == SKIP)
    return q.get("decision") == "proceed" and questions == [] and state.get("conversation") == []


def diagnostic_only(a, b, diagnostic_skip):
    """True 表示只能定位原因，不可计分。除已核验的固定跳过差异外，不同输入一律中止。"""
    fields = ("followup", "sourceConversation")
    def meta(row):
        return {k: row[k] for k in fields if k in row}

    if canonical(meta(a)) != canonical(meta(b)):
        raise ValueError("follow-up source or strategy mismatch")
    for r in (a, b):
        if not isinstance(r.get("input"), dict) or not r["input"]:
            raise ValueError("missing input")
        if r.get("followup") == "answer" and (r.get("effectiveConversationRecorded") is not True
                or not isinstance(r["input"].get("conversation"), list)):
            raise ValueError("effective follow-up answers not recorded")
    if canonical(a["input"]) == canonical(b["input"]):
        return False
    if diagnostic_skip and recorded_skip(a) and recorded_skip(b) and a["question"]["decision"] != b["question"]["decision"]:
        def before_question(row):
            return {k: v for k, v in row["input"].items() if k != "conversation"}
        if before_question(a) and canonical(before_question(a)) == canonical(before_question(b)):
            return True
    raise ValueError("input mismatch")
