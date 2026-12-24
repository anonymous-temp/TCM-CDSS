// CLAUDE.md 的字节预算与历史档案的对应关系（第一一五轮）。
//
// CLAUDE.md 每个对话、每次上下文压缩之后都要整份重读。它曾长到 114 万字节，84% 是各轮流水账。
// 这里钉三件事：① 正文不超预算；② docs/history/INDEX.md 与目录里的文件一一对应；③ 正文里的 (history: NNN) 都指得到文件。
// 超预算时把细节写进该轮的历史文件，不要放宽上限。
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAX_BYTES = 60_000;
const HISTORY_FILE = /^\d{3}[a-z]?-.+\.md$/u;

function problems({ claude, index, files }) {
  const found = [];
  const bytes = Buffer.byteLength(claude);
  if (bytes > MAX_BYTES) found.push(`over-budget: CLAUDE.md ${bytes} 字节，上限 ${MAX_BYTES}；把细节移到 docs/history/`);

  const listed = [...index.matchAll(/^\| *([^ |]+\.md) *\|/gmu)].map((match) => match[1]);
  const actual = files.filter((name) => name !== "INDEX.md");
  for (const name of actual) {
    if (!HISTORY_FILE.test(name)) found.push(`bad-name: docs/history/${name} 应为 NNN-短名.md`);
    if (!listed.includes(name)) found.push(`not-indexed: docs/history/${name} 在 INDEX.md 里没有一行`);
  }
  for (const [position, name] of listed.entries()) {
    if (!actual.includes(name)) found.push(`missing-file: INDEX.md 列了 ${name}，目录里没有`);
    if (listed.indexOf(name) !== position) found.push(`duplicate-row: INDEX.md 重复列了 ${name}`);
  }
  const numbers = actual.map((name) => name.match(/^\d{3}[a-z]?/u)?.[0]);
  for (const [position, number] of numbers.entries()) {
    if (number && numbers.indexOf(number) !== position) found.push(`duplicate-number: 编号 ${number} 有两个文件`);
  }

  // 正文说明写法时会出现字面的 (history: NNN)，不算引用。
  for (const [reference, list] of claude.matchAll(/\(history:([^)]*)\)/gu)) {
    for (const number of list.split(",").map((part) => part.trim())) {
      if (number !== "NNN" && !numbers.includes(number)) found.push(`dangling-reference: ${reference} 里的 ${number} 没有对应文件`);
    }
  }
  return found;
}

const historyDir = path.join(root, "docs/history");
const current = {
  claude: readFileSync(path.join(root, "CLAUDE.md"), "utf8"),
  index: readFileSync(path.join(historyDir, "INDEX.md"), "utf8"),
  files: readdirSync(historyDir).sort(),
};
assert.deepEqual(problems(current), []);
assert.ok(current.files.length > 100, "历史档案不该是空的");
assert.ok([...current.claude.matchAll(/\(history: \d{3}/gu)].length > 20, "正文引用没有被识别到");

// 反证：每一类违规都必须被抓到，且只报那一类。
const kinds = (state) => [...new Set(problems(state).map((line) => line.split(":")[0]))];
const some = current.files.find((name) => HISTORY_FILE.test(name));
const withoutRow = current.index.split("\n").filter((line) => !line.includes(some)).join("\n");
assert.notEqual(withoutRow, current.index);
assert.deepEqual(kinds({ ...current, claude: `${current.claude}${"字".repeat(MAX_BYTES / 3)}` }), ["over-budget"]);
assert.deepEqual(kinds({ ...current, index: withoutRow }), ["not-indexed"]);
assert.deepEqual(kinds({ ...current, index: `${current.index}| 899-nowhere.md | — | — | — | x |\n` }), ["missing-file"]);
assert.deepEqual(kinds({ ...current, claude: `${current.claude}\n(history: 007, 899)\n` }), ["dangling-reference"]);

console.log(`claude-md-budget: CLAUDE.md ${Buffer.byteLength(current.claude)} / ${MAX_BYTES} 字节，历史文件 ${current.files.length - 1} 个`);
