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
