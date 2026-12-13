import { readJsonRequest } from "@/lib/diagnosis-request";
import { normalizeCaseStateInput } from "@/lib/reasoning-terminology.server";
import {
  interpretM02Answer,
  type M02AnswerInterpretationFailureCode,
} from "@/lib/m02-answer-interpreter.server";
import { parseM02Plan } from "@/lib/m02-question-contract";
import { requireCustomerContext } from "@/lib/customer-context";
import { withClinicalResponseArchive } from "@/lib/request-archive.server";

export const runtime = "nodejs";

function typedFailure(
  code: M02AnswerInterpretationFailureCode,
  message: string,
  status: number,
) {
  return Response.json({
    ok: false,
    failure: { code, message, retryable: false, attempts: 0 },
  }, { status });
}

function failureStatus(code: M02AnswerInterpretationFailureCode): number {
  if (code === "invalid_request" || code === "invalid_case_state") return 400;
  if (code === "invalid_plan" || code === "invalid_answer") return 422;
  // 回答无法逐题归属是业务结果不是请求错误：200 + ok:false，医生原话由调用方保留
  //（与 2026-08-25 起「解释失败不出 5xx」的口径一致）。
  return 200;
}

async function handlePost(req: Request) {
  const parsed = await readJsonRequest(req, { maxBytes: 1_000_000 });
  if (!parsed.ok) {
    return typedFailure(
      "invalid_request",
      parsed.response.status === 413 ? "请求体超过 1000000 字节限制。" : "请求体不是有效 JSON。",
      parsed.response.status,
    );
  }
  if (!parsed.body || typeof parsed.body !== "object" || Array.isArray(parsed.body)) {
    return typedFailure("invalid_request", "请求体必须是 JSON 对象。", 400);
  }

  const body = parsed.body as Record<string, unknown>;
  if (body.caseState == null || body.m02Plan == null || body.answer == null) {
    return typedFailure("invalid_request", "caseState、m02Plan 和 answer 均为必填项。", 400);
  }

  const caseState = normalizeCaseStateInput(body.caseState);
  if (!caseState) return typedFailure("invalid_case_state", "caseState 无效。", 400);
  const customer = await requireCustomerContext(req, caseState);
  if (!customer.ok) return customer.response;

  const plan = parseM02Plan(body.m02Plan);
  if (!plan || plan.decision !== "ask" || plan.questions.length === 0) {
    return typedFailure("invalid_plan", "m02Plan 必须是已验证且包含问题的 M02 ask plan。", 422);
  }

  if (typeof body.answer !== "string" || !body.answer.trim() || body.answer.trim().length > 6_000) {
    return typedFailure("invalid_answer", "answer 必须是 1 至 6000 字符的自由文本。", 422);
  }

  const result = interpretM02Answer({ plan, doctorAnswer: body.answer });
  return result.ok
    ? Response.json(result)
    : Response.json(result, { status: failureStatus(result.failure.code) });
}

// 临床请求与响应都加密留存（用户 2026-10-26 D3），见 request-archive.server.ts。
export const POST = withClinicalResponseArchive(handlePost);
