"""两臂的输入核对。诊断模式只多保留一种可从 M02 原始输出复算的不可比记录。"""
import json


SKIP = [{"role": "user", "content": "本次未能确认，请继续现场评估"}]


def canonical(value):
    # 字段顺序无关，布尔值、数值、缺字段和显式 null 不混同。
    return json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":"))


def valid_history(messages):
    if messages == [] or messages == SKIP:
        return True
    return (len(messages) == 2 and all(isinstance(m, dict) and set(m) == {"role", "content"}
            and m["role"] == role and isinstance(m["content"], str) and m["content"].strip()
            for m, role in zip(messages, ("assistant", "user"))) and messages[1] != SKIP[0])


def recorded_skip(row, *, fixed=False):
    q = row.get("question")
    state = row.get("input")
    if (row.get("followup") != "skip" or row.get("effectiveConversationRecorded") is not True
            or not isinstance(row.get("sourceConversation"), list)
            or not isinstance(state, dict) or not isinstance(q, dict) or q.get("status") != 200
            or q.get("errors") != [] or q.get("reuse") or q.get("ended") is False or q.get("error")):
        return False
    target = SKIP
    if fixed:
        history = row["sourceConversation"]
        if q.get("ended") is not True:
            return False
        if row.get("auditSkipMode") == "recorded-v1" and valid_history(history):
            target = history or SKIP
        elif row.get("auditSkipMode") != "fixed-v1" or history:
            return False
    questions = q.get("questions")
    if q.get("decision") == "ask":
        return bool(isinstance(questions, list) and questions
                    and all(isinstance(item, dict) and isinstance(item.get("question"), str)
                            and item["question"].strip() for item in questions)
                    and state.get("conversation") == target)
    return q.get("decision") == "proceed" and questions == [] and state.get("conversation") == (target if fixed else [])


def diagnostic_only(a, b, diagnostic_skip):
    """True 表示只能定位原因，不可计分。除已核验的固定跳过差异外，不同输入一律中止。"""
    fields = ("followup", "sourceConversation", "auditSkipMode", "gold", "expect")
    def meta(row):
        return {k: row[k] for k in fields if k in row}

    if canonical(meta(a)) != canonical(meta(b)):
        raise ValueError("follow-up source or strategy mismatch, or different reference answers")
    for r in (a, b):
        if not isinstance(r.get("input"), dict) or not r["input"]:
            raise ValueError("missing input")
        if "auditSkipMode" in r and not recorded_skip(r, fixed=True):
            raise ValueError("invalid fixed skip evidence")
        # 两边同时丢失固定对照标记，也不能把 proceed 后人为加的一句算作原流程。
        if "auditSkipMode" not in r and r.get("followup") == "skip" and r.get("effectiveConversationRecorded") is True:
            q = r.get("question")
            if isinstance(q, dict) and q.get("decision") in ("ask", "proceed") and not recorded_skip(r):
                raise ValueError("invalid original skip evidence")
        if r.get("followup") == "answer" and (r.get("effectiveConversationRecorded") is not True
                or not isinstance(r["input"].get("conversation"), list)):
            raise ValueError("effective follow-up answers not recorded")
    if canonical(a["input"]) == canonical(b["input"]):
        return False
    if "auditSkipMode" in a:
        raise ValueError("fixed skip input mismatch")
    if diagnostic_skip and recorded_skip(a) and recorded_skip(b) and a["question"]["decision"] != b["question"]["decision"]:
        def before_question(row):
            return {k: v for k, v in row["input"].items() if k != "conversation"}
        if before_question(a) and canonical(before_question(a)) == canonical(before_question(b)):
            return True
    raise ValueError("input mismatch")
