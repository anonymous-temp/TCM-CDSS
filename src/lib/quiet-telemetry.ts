/**
 * 预发推演期间静音确定性步骤里的遥测（第一一五轮，m03 通读预发）。
 *
 * 通读预发沿与交付相同的确定性步骤先推演一遍，那些步骤里有计数型日志；推演不是交付，日志照记会让同一病例记两次。
 * 只包同步调用：调用期间不让出事件循环，别的请求看不到这个标志。这个模块不引任何 Node 依赖（页面包也会打到引用它的模块）。
 */
let quietDepth = 0;

export function quietTelemetry<T>(work: () => T): T {
  quietDepth += 1;
  try { return work(); } finally { quietDepth -= 1; }
}

export const telemetryQuieted = (): boolean => quietDepth > 0;
