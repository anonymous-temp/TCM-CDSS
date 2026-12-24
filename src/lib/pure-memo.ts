/**
 * 纯函数（同一输入永远同一输出、只读启动时载入的常量表）的有界缓存（第七十轮，结果审查：开方阶段约三分之一是服务端纯计算，
 * CPU 采样约 45% 花在药名身份解析上——方义逐段查「是不是药名」，同一个字串在一次开方里被查上千次）。
 * 只用于不读环境变量、不读请求状态的函数；返回对象的由调用方自己复制（见各处包装），缓存里的值不交给调用方改。
 * 超过上限时按插入顺序丢掉最早的一半（服务长跑不无限增长）。
 */
export function boundedStringMemo<T>(fn: (key: string) => T, max = 20_000): (key: string) => T {
  // CDSS_PURE_MEMO=false 关掉缓存（同一棵代码树里做逐字节比对用；读一次，模块载入时定）。
  if (typeof process !== "undefined" && process.env?.CDSS_PURE_MEMO === "false") return fn;
  const cache = new Map<string, T>();
  return (key: string) => {
    if (cache.has(key)) return cache.get(key) as T;
    const value = fn(key);
    if (cache.size >= max) {
      let drop = Math.floor(max / 2);
      for (const old of cache.keys()) {
        cache.delete(old);
        if (--drop <= 0) break;
      }
    }
    cache.set(key, value);
    return value;
  };
}

/**
 * 一次请求之内、对同一份正文重复做的整套加工（交付投影、重渲染）只算一遍（第一一五轮）。只留最近几份，随请求释放。
 * 正文之外的输入（选项、病历、开关）在一次请求里不变，由调用处保证；shareable 为 false 时（例如正在记改写账本）照常每次现算。
 */
export function requestContentMemo(fn: (content: string) => string, shareable: () => boolean = () => true, max = 8): (content: string) => string {
  if (process.env.CDSS_PURE_MEMO === "false") return fn;
  const cache = new Map<string, string>();
  return (content) => {
    if (!shareable()) return fn(content);
    const hit = cache.get(content);
    if (hit !== undefined) return hit;
    const value = fn(content);
    if (cache.size >= max) cache.delete(cache.keys().next().value as string);
    cache.set(content, value);
    return value;
  };
}

/**
 * 按归属对象登记的结果表（第一一六轮）：open(owner) 之后，同一归属下「同一种计算＋全部参数相同」只算一次，表随归属对象一起释放。
 * 键由全部参数拼成，不由调用处挑，漏不掉哪一个；归属对象本身在键里只记一个占位（它就是表的归属，不会变）。
 * 返回的是副本：调用方会改返回的对象，不能改到表里的那一份。没 open 过、归属缺失或 shareable 为假时每次现算。
 */
export function ownedResultMemo(shareable: () => boolean = () => true) {
  const tables = new WeakMap<object, Map<string, unknown>>();
  return {
    open(owner: object): void { tables.set(owner, new Map()); },
    once<T>(owner: object | null | undefined, kind: string, args: readonly unknown[], compute: () => T): T {
      const table = owner && shareable() ? tables.get(owner) : undefined;
      if (!table) return compute();
      const key = JSON.stringify([kind, ...args.map((arg) => arg === owner ? "<owner>" : arg)]);
      if (!table.has(key)) table.set(key, compute());
      return structuredClone(table.get(key)) as T;
    },
  };
}
