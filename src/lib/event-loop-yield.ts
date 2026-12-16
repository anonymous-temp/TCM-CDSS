/**
 * 让出一次事件循环（第一〇九轮）。服务是单进程单线程：一次开方在模型返回之后有一秒上下的纯计算连着跑，
 * 这段时间里别的诊所的追问、辨证收不到上游数据、也发不出请求。在各步之间让出，让排队的收发先走；本次计算的顺序和结果不变。
 */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
