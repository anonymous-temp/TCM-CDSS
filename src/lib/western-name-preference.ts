import source from "../data/western-name-preferred.source.json" with { type: "json" };

/** 同一诊断的约定写法。只查同义名称，保留待查状态，不推导病程、分型或确诊。 */
export function preferredWesternNameForm(name: string): string {
  const bare = name.replace(/待查$/u, "");
  if (!Object.hasOwn(source.names, bare)) return name;
  const preferred = source.names[bare as keyof typeof source.names];
  return preferred + name.slice(bare.length);
}
