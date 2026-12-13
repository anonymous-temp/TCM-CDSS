import { readCustomerBoundCaseStateRequest } from "@/lib/diagnosis-request";
import { buildSafetyView, safetyViewDigest, safetyViewWireBody } from "@/lib/safety-view.server";

// 医生页面内部路由：当前病例状态的确定性安全核对结果（与服务端阶段路由同一份 diagnosis-safety 实现）。
// - 认证、同源校验由 src/proxy.ts（matcher /api/:path*）负责；病例经认证客户上下文绑定（租户隔离）。
// - 不调模型（故不在模型限流名单里）、不在临床留存闭集里（请求体不落盘）、响应 no-store、日志不带内容。
// - 页面只认回显摘要与它发出的病例状态逐字一致的结果（safety-view.ts）。
export async function POST(req: Request) {
  const parsed = await readCustomerBoundCaseStateRequest(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body as { caseState?: unknown; stateDigest?: unknown };
  const stateDigest = safetyViewDigest(body.caseState);
  if (typeof body.stateDigest === "string" && body.stateDigest !== stateDigest) {
    return Response.json({ error: "stateDigest does not match caseState" }, { status: 400, headers: { "cache-control": "private, no-store" } });
  }
  return Response.json(safetyViewWireBody(buildSafetyView(parsed.caseState, stateDigest)), {
    headers: { "cache-control": "private, no-store" },
  });
}
