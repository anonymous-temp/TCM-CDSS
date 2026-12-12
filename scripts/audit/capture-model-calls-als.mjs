// 截获每次模型调用（输出全文 + 提示词各段长度，不存提示词正文），按病例归属：用 AsyncLocalStorage，不靠病历指纹
//（指纹法在同一现病史的多个变体间串号，第五十五轮实测）。--import 预加载；驱动脚本（regress-customer-shape.mjs）
// 在 TRACE_DIR 设了时把每个病例包进 globalThis.__cdssTraceAls.run({ key, run }, …)。
// 输出：TRACE_DIR/<pid>-<序号>.json（0600）：key、run、t、ms、model、task（schema/工具名）、sys（系统提示前 160 字）、
// promptChars、sections（【…】段名与字数）、usage（上游返回时）、stream、content（拼好的输出全文）。
import fs from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";

const dir = process.env.TRACE_DIR;
if (dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const als = new AsyncLocalStorage();
  globalThis.__cdssTraceAls = als;
  const real = globalThis.fetch;
  let n = 0;
  const assemble = (text) => {
    if (!text.includes("data:")) {
      try {
        const j = JSON.parse(text);
        const m = j.choices?.[0]?.message;
        return { content: m?.content || (m?.tool_calls ? m.tool_calls.map((c) => c.function?.arguments || "").join("") : ""), usage: j.usage || null };
      } catch { return { content: text.slice(0, 40000), usage: null }; }
    }
    let content = ""; let usage = null;
    for (const line of text.split("\n")) {
      if (!line.startsWith("data:")) continue;
      const p = line.slice(5).trim(); if (p === "[DONE]") continue;
      try {
        const j = JSON.parse(p);
        const d = j.choices?.[0]?.delta;
        if (d?.content) content += d.content;
        const t = d?.tool_calls?.[0]?.function?.arguments; if (t) content += t;
        if (j.usage) usage = j.usage;
      } catch { /* 半截行 */ }
    }
    return { content, usage };
  };
  const sectionsOf = (messages) => {
    const all = (Array.isArray(messages) ? messages : []).map((m) => typeof m?.content === "string" ? m.content : JSON.stringify(m?.content ?? "")).join("\n");
    const heads = [...all.matchAll(/【([^】\n]{1,40})】/gu)];
    const out = [];
    for (let i = 0; i < heads.length; i += 1) {
      const start = heads[i].index; const end = i + 1 < heads.length ? heads[i + 1].index : all.length;
      out.push([heads[i][1], end - start]);
    }
    return { promptChars: all.length, sections: out };
  };
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input?.url || String(input);
    if (!/chat\/completions/.test(url) || !init?.body) return real(input, init);
    const ctx = als.getStore() || {};
    const id = `${process.pid}-${String(++n).padStart(6, "0")}`;
    let body = {};
    try { body = JSON.parse(typeof init.body === "string" ? init.body : new TextDecoder().decode(init.body)); } catch { /* 非 JSON */ }
    const t0 = Date.now();
    const res = await real(input, init);
    const meta = { key: ctx.key ?? null, run: ctx.run ?? null, stage: ctx.stage ?? null, t: t0, model: body.model, stream: Boolean(body.stream),
      task: body.response_format?.json_schema?.name || body.tools?.[0]?.function?.name || null,
      sys: String(body.messages?.[0]?.content || "").slice(0, 160), ...sectionsOf(body.messages), status: res.status };
    res.clone().text().then((t) => {
      const { content, usage } = assemble(t);
      fs.writeFileSync(`${dir}/${id}.json`, JSON.stringify({ ...meta, ms: Date.now() - t0, usage, content }), { mode: 0o600 });
    }).catch(() => {});
    return res;
  };
}
