// 同一进程同一目标的原子落盘按调用顺序完成。避免旧结果写得慢却在新结果之后 rename。
// 不同目标各自并发；上一笔失败不阻断下一笔。队列只保留尚未完成的末笔，调用方处理错误。
const pendingWrites = new Map<string, Promise<void>>();

export async function orderedWrite(path: string, run: () => Promise<void>): Promise<void> {
  const previous = pendingWrites.get(path);
  const current = previous ? previous.then(run, run) : run();
  pendingWrites.set(path, current);
  try {
    await current;
  } finally {
    if (pendingWrites.get(path) === current) pendingWrites.delete(path);
  }
}

export function waitForWrite(path: string): Promise<void> | undefined {
  return pendingWrites.get(path)?.catch(() => undefined);
}
