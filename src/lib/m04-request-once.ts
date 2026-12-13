/**
 * 同一请求里按键只算一次（重做 G7，开方调用减量）。
 *
 * 开方的候选准备在首轮和每个修复轮各进一次。输入没变的小任务（治疗项目核对：项目内容相同）第二次进来时用第一次的结果；
 * 正在算的并进去等。没算出结果（undefined）或失败的不留，下一次照算——与原来每次独立发请求时一样，失败不被当成结论。
 * 纯逻辑、不引任何模块，供路由与测试共用。
 */
export function onceInRequest<T>(
  memo: Map<string, Promise<T | undefined>>,
  key: string,
  compute: () => Promise<T | undefined>,
): Promise<T | undefined> {
  const known = memo.get(key);
  if (known) return known;
  const started = compute();
  memo.set(key, started);
  const forget = () => {
    if (memo.get(key) === started) memo.delete(key);
  };
  // 失败由调用方处理，清理订阅本身不能再产生一条未处理的拒绝。
  void started.then((result) => { if (result === undefined) forget(); }, forget);
  return started;
}
