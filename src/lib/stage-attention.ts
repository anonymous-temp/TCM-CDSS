/**
 * 这次阶段计算有没有人在等（2026-12-23 第一一四轮）。
 *
 * 追问发出时服务端按「不回答」提前算辨证和开方，这时没有人在等，多等几秒换一份更好的结果不花医生的时间；医生点了跳过、请求并进来以后，
 * 就按有人在等处理。只影响「多等多久」，不影响用哪些步骤、不进结果。
 */
export type StageAttention = {
  /** 现在有没有人在等。 */
  waiting: () => boolean;
  /** 有人来了就完成；一开始就有人等的，立即完成。 */
  arrived: Promise<void>;
  arrive: () => void;
};

export function stageAttention(waiting: boolean): StageAttention {
  let present = waiting;
  let resolve: () => void = () => undefined;
  const arrived = new Promise<void>((done) => { resolve = done; });
  if (present) resolve();
  return { waiting: () => present, arrived, arrive: () => { present = true; resolve(); } };
}

/** 等一个结果：没人在等时最多等 quietMs；有人在等（或等的中途有人来了）时，从那一刻起最多再等 waitingMs。等不到返回 undefined。 */
export async function withinAttention<T>(promise: Promise<T>, attention: StageAttention | undefined, waitingMs: number, quietMs: number): Promise<T | undefined> {
  const timers: Array<ReturnType<typeof setTimeout>> = [];
  const after = (ms: number) => new Promise<undefined>((resolve) => { timers.push(setTimeout(() => resolve(undefined), ms)); });
  try {
    if (!attention || attention.waiting()) return await Promise.race([promise, after(waitingMs)]);
    return await Promise.race([promise, after(quietMs), attention.arrived.then(() => after(waitingMs))]);
  } finally {
    timers.forEach((timer) => clearTimeout(timer));
  }
}
