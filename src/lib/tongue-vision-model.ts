import { getPrimaryTextModelConfig, textModelConfigForModel, textModelRequestTuning, type TextModelConfig } from "./text-model";

export type TongueVisionModelConfig = {
  provider: "deepseek" | "glm" | "primary" | "unsupported";
  providerLabel: string;
  model: string;
  apiKey: string;
  endpoint: string;
  enabled: boolean;
  configured: boolean;
  disabledReason?: TextModelConfig["disabledReason"] | "disabled" | "unsupported_provider" | "unsupported_vision_model";
  requestTuning: Record<string, unknown>;
  missingMessage: string;
};

/** Only the explicitly verified primary model may receive images; never fall back to another key. */
export function getTongueVisionModelConfig(): TongueVisionModelConfig {
  const enabled = process.env.GLM_VISION_ENABLED !== "false";
  // 缺省走 DeepSeek（第七十二轮，用户 2026-12-04 定：GLM 账号不再维护）。54 张舌象实测 deepseek-flash 中位 2.1 秒、
  // 输入约 1.4k token，GLM 10.4 秒、约 5.6k；看图裁定不比 GLM 差（GLM 常规舌照多写成同一句「淡红胖大齿痕」）。
  // glm 保留作回退：TONGUE_VISION_PROVIDER=glm。
  const provider = process.env.TONGUE_VISION_PROVIDER?.trim().toLowerCase() || "deepseek";
  if (provider === "deepseek") {
    // 端点与密钥按模型家族取（与各小任务同一个 textModelConfigForModel）：生产主文本供应商是百炼，
    // 旧的 primary 选项要求主供应商就是 DeepSeek，在生产配置下永远不可用。
    // DeepSeek 官方文档：只有 deepseek-flash 接受图片（deepseek-v4-pro 不支持），这里只放行它。
    const model = process.env.TONGUE_VISION_MODEL?.trim() || "deepseek-flash";
    const family = textModelConfigForModel(model);
    const supportsVision = model === "deepseek-flash";
    const secureTransport = family.baseUrl.startsWith("https://");
    const disabledReason = !enabled ? "disabled"
      : !supportsVision ? "unsupported_vision_model"
        : family.disabledReason || (!secureTransport ? "insecure_transport" : undefined);
    return {
      provider,
      providerLabel: "DeepSeek vision",
      model,
      apiKey: family.apiKey,
      endpoint: `${family.baseUrl}/chat/completions`,
      enabled,
      configured: enabled && supportsVision && family.configured && secureTransport,
      disabledReason,
      requestTuning: textModelRequestTuning(model, { reasoningEffort: "low", thinkingEnabled: false }),
      missingMessage: disabledReason === "missing_api_key"
        ? "DeepSeek API key not configured for tongue vision"
        : "DeepSeek 舌象识别仅支持已批准的 HTTPS 端点与 deepseek-flash 模型",
    };
  }
  if (provider === "glm") {
    const apiKey = process.env.GLM_API_KEY?.trim() || "";
    return {
      provider,
      providerLabel: "GLM vision",
      model: process.env.GLM_VISION_MODEL?.trim() || "glm-5v-turbo",
      apiKey,
      endpoint: "https://open.bigmodel.cn/api/paas/v4/chat/completions",
      enabled,
      configured: enabled && Boolean(apiKey),
      disabledReason: !enabled ? "disabled" : !apiKey ? "missing_api_key" : undefined,
      requestTuning: { thinking: { type: process.env.GLM_VISION_THINKING_ENABLED === "true" ? "enabled" : "disabled" } },
      missingMessage: "GLM_API_KEY not configured",
    };
  }
  if (provider === "primary") {
    const primary = getPrimaryTextModelConfig();
    const supportsVision = primary.provider === "openai-compatible" && primary.model === "deepseek-flash";
    // Unlike development text fixtures, image transport always requires HTTPS. Host/vendor
    // approval remains owned by the existing primary configuration; no separate endpoint or key.
    const secureTransport = primary.baseUrl.startsWith("https://");
    const disabledReason = !enabled ? "disabled"
      : primary.disabledReason || (!secureTransport ? "insecure_transport"
        : !supportsVision ? "unsupported_vision_model" : undefined);
    return {
      provider,
      providerLabel: primary.providerLabel,
      model: primary.model,
      apiKey: primary.apiKey,
      endpoint: `${primary.baseUrl}/chat/completions`,
      enabled,
      configured: enabled && primary.configured && secureTransport && supportsVision,
      disabledReason,
      requestTuning: textModelRequestTuning(primary.model, { reasoningEffort: "low", thinkingEnabled: false }),
      missingMessage: disabledReason === "missing_api_key"
        ? `${primary.keyVariable} not configured for ${primary.providerLabel} tongue vision`
        : `${primary.providerLabel} 舌象识别仅支持已批准的 HTTPS 端点与 deepseek-flash 模型`,
    };
  }
  return {
    provider: "unsupported",
    providerLabel: "Tongue vision",
    model: "unconfigured",
    apiKey: "",
    endpoint: "",
    enabled,
    configured: false,
    disabledReason: !enabled ? "disabled" : "unsupported_provider",
    requestTuning: {},
    missingMessage: "TONGUE_VISION_PROVIDER must be deepseek, glm or primary",
  };
}
