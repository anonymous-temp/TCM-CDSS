import { readJsonBodyWithLimit } from "@/lib/http-guard";
import { canonicalTcmHerbIdentity } from "@/lib/tcm-herb-canonical-identity";
import { findTcmHerbPairIncompatibilities } from "@/lib/tcm-knowledge";
import {
  HERB_SAFETY_FACTS_MAX_NAMES,
  HERB_SAFETY_FACTS_MAX_NAME_CHARS,
  HERB_SAFETY_FACTS_VERSION,
  herbSafetyFactsNamesAcceptable,
  type HerbSafetyFacts,
} from "@/lib/herb-safety-facts";

// 医生页面内部路由：药名身份归一与十八反配对的确定性结果（与服务端开方合同、警示分级同一份实现）。
// 只收药名清单，不收病历；结果逐字回显请求清单，页面据此判断响应是否对应当前药味。
// 认证与同源校验由 src/proxy.ts（matcher /api/:path*）负责；不发外部模型调用，故不在模型限流名单里。
const MAX_BODY_BYTES = 32_000;

function noStore(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
}

export async function POST(req: Request) {
  const parsed = await readJsonBodyWithLimit(req, MAX_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const names = parsed.body && typeof parsed.body === "object" && !Array.isArray(parsed.body)
    ? (parsed.body as { names?: unknown }).names
    : undefined;
  if (!herbSafetyFactsNamesAcceptable(names)) {
    return noStore({
      error: `names must be 1-${HERB_SAFETY_FACTS_MAX_NAMES} strings of at most ${HERB_SAFETY_FACTS_MAX_NAME_CHARS} characters`,
    }, 400);
  }
  const body: HerbSafetyFacts = {
    version: HERB_SAFETY_FACTS_VERSION,
    names: [...names],
    identities: names.map((name) => canonicalTcmHerbIdentity(name)),
    pairs: findTcmHerbPairIncompatibilities(names)
      .map(({ leftDrug, rightDrug, category, basis }) => ({ leftDrug, rightDrug, category, basis })),
  };
  return noStore(body);
}
