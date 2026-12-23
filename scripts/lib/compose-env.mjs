// docker-compose.yml 里应用容器的环境（第一一五轮 H02/R06）。
//
// 生产容器实际拿到的就是 `services.tcm-cdss.environment` 这一段再加部署覆盖文件；端到端套件按它起环境，
// 开关清单按它判「透传没透传」。仓库没有 YAML 依赖，这里只认本文件用到的写法：`键: 值`、整值引号、
// `${名字}` / `${名字:-缺省}` / `${名字:?提示}`。认不出的行直接抛错，不静默跳过——compose 换了写法时
// 宁可让套件红，也不能让它按一份缺了几项的环境跑绿。
import { readFileSync } from "node:fs";

export function composeEnvironmentEntries(file = "docker-compose.yml", service = "tcm-cdss") {
  const lines = readFileSync(file, "utf8").split("\n");
  const entries = [];
  let inService = false;
  let inEnvironment = false;
  for (const line of lines) {
    if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(line)) {
      inService = line.trim() === `${service}:`;
      inEnvironment = false;
      continue;
    }
    if (!inService) continue;
    if (/^ {4}[A-Za-z_]+:/.test(line)) {
      inEnvironment = /^ {4}environment:\s*$/.test(line);
      continue;
    }
    if (!inEnvironment || !line.trim() || line.trim().startsWith("#")) continue;
    const match = /^ {6}([A-Z0-9_]+):\s?(.*)$/.exec(line);
    if (!match) throw new Error(`docker-compose environment 有认不出的行：${line}`);
    let value = match[2].trim();
    if (/^".*"$/.test(value) || /^'.*'$/.test(value)) value = value.slice(1, -1);
    entries.push({ name: match[1], value });
  }
  if (!entries.length) throw new Error(`docker-compose 里没有读到 ${service} 的 environment`);
  return entries;
}

/**
 * compose 插值后的容器环境。`provided` 是部署时给 compose 的变量（密钥占位、IMAGE_TAG 等）：
 * 只认它，不读当前 shell，免得开发机上的变量混进「生产组合」。`${X:?}` 没给就抛错。
 */
export function composeContainerEnv(provided = {}, file = "docker-compose.yml") {
  const out = {};
  for (const { name, value } of composeEnvironmentEntries(file)) {
    out[name] = value.replace(/\$\{([A-Z0-9_]+)(?::([-?])([^}]*))?\}/g, (_all, ref, op, rest) => {
      const given = provided[ref];
      if (given !== undefined && given !== "") return given;
      if (op === "?") throw new Error(`docker-compose 要求 ${ref}：${rest}`);
      return op === "-" ? rest : "";
    });
  }
  return out;
}
