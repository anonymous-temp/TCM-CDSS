// 红旗判别项核对请求逐字节钉住（按需裁剪清单的试验写法已删除，2026-12-16）。只构造请求，不发模型调用。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { fsCache: false, alias: {
  "@": resolve("src"), "server-only": resolve("node_modules/next/dist/compiled/server-only/empty.js"),
} });
const { buildRedflagDiscriminatorRequest: build } = await jiti.import("../src/lib/redflag-discriminator-screen.server.ts");

const bytes = readFileSync(new URL("./fixtures/redflag-discriminator-screen-set.json", import.meta.url));
assert.equal(createHash("sha256").update(bytes).digest("hex"), "3b64d657545b059ba24861a49e2bbfb65911b8e24bba735228471277a23ae480", "合成集被替换");
const { development, heldOut, controls } = JSON.parse(bytes).sets;
const inputs = [...development, ...heldOut, ...controls,
  { record: "过敏史：对鸡蛋过敏。", ageMonths: 348, pregnant: true },
  { record: "过敏史：否认鸡蛋过敏。" },
];
const requests = inputs.map(({ record, ageMonths, pregnant }) => build(record, { ageMonths, pregnant }));
// 5ba2b781 的原始构造器，35 条合成输入（含妊娠和未知年龄）。
assert.equal(createHash("sha256").update(JSON.stringify(requests)).digest("hex"),
  "1b4584bba1353befd77f2ff4d2cd49f5ebb12d5e875e97d9d90a3c38878af692");
console.log(JSON.stringify({ inputs: inputs.length }));
