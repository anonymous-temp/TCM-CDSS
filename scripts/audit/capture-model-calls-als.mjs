// 截获每次模型调用（输出全文 + 提示词各段长度，不存提示词正文），按病例归属：用 AsyncLocalStorage，不靠病历指纹
//（指纹法在同一现病史的多个变体间串号，第五十五轮实测）。--import 预加载；驱动脚本（regress-customer-shape.mjs）
// 在 TRACE_DIR 设了时把每个病例包进 globalThis.__cdssTraceAls.run({ key, run }, …)。
// 输出：TRACE_DIR/<pid>-<序号>.json（0600）：key、run、t、ms、model、task（schema/工具名）、sys（系统提示前 160 字）、
// promptChars、sections（【…】段名与字数）、usage（上游返回时）、stream、content（拼好的输出全文）。
import fs from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { channel } from "node:diagnostics_channel";
import { AsyncLocalStorage } from "node:async_hooks";

const dir = process.env.TRACE_DIR;
if (dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const session = globalThis.__cdssTraceProcessSession ??= randomBytes(16).toString("hex");
  const als = new AsyncLocalStorage();
  globalThis.__cdssTraceAls = als;
  // 旧版只数 fetch，回放 46 次调用会被误报成 0。区分逻辑调用与网络请求。
  const info = console.info;
  console.info = (...args) => {
    const ctx = als.getStore();
    if (ctx && args[0] === "[tcm-cdss:telemetry] model_call_memo" && args[1]?.hit) {
      ctx.memoHits ??= {};
      const stage = ctx.stage || "?";
      ctx.memoHits[stage] = (ctx.memoHits[stage] || 0) + 1;
    }
    return info(...args);
  };
  const pending = new Set();
  // 正常下发与快照恢复都在模型采纳通道发出 part=prescribe。此时克隆响应可能还没读完。
  // 先冻结该时刻已发的请求编号，等原文采集结束再绑定。不同调用同文时绝不按先后猜测。
  const drafts = new Map();
  const prescriptions = [];
  globalThis.__cdssTraceFlush = async () => {
    await Promise.all([...pending]);
    for (const { ids, record, write } of prescriptions.splice(0)) {
      const { source, digest } = record;
      const hashes = source === undefined ? [digest]
        : Array.isArray(source?.steps) ? [source.initial, ...source.steps.map(step => step?.patch)] : [];
      const callIds = hashes.map(hash => {
        if (!hash) return null;
        const matches = ids.filter(id => drafts.get(id) === hash);
        return matches.length === 1 ? matches[0] : null;
      });
      write({ ...record, processSession:session, callIds });
    }
  };
  const real = globalThis.fetch;
  let n = 0;
  // 取舍记录与网络调用分目录，不能把核验回执算作请求或响应。
  channel("cdss.audit.model-adoption").subscribe(({ part, digest, fields, source, sentences, templateTimeline }) => {
    const ctx = als.getStore();
    if (!ctx) return;
    const folder = `${dir}/decisions`;
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const id = `${process.pid}-${String(++n).padStart(6, "0")}`;
    const record = { key:ctx.key, run:ctx.run, stage:ctx.stage, t:Date.now(), part, digest, fields, source, sentences, templateTimeline };
    const write = row => fs.writeFileSync(`${folder}/${id}.json`, JSON.stringify(row), { mode:0o600, flag:"wx" });
    if (part === "prescribe") {
      const ids = (ctx.traceRequests ?? []).filter(r => r.stage === "prescribe").map(r => r.id);
      prescriptions.push({ids,record,write});
    } else write(record);
  });
  const assemble = (text) => {
    if (!/^data:/m.test(text)) {
      try {
        const j = JSON.parse(text);
        const m = j.choices?.[0]?.message;
        return { content: m?.content || (m?.tool_calls ? m.tool_calls.map((c) => c.function?.arguments || "").join("") : ""),
          finishReason: j.choices?.[0]?.finish_reason ?? null, usage: j.usage || null };
      } catch { return { content: text.slice(0, 40000), usage: null, finishReason: null }; }
    }
    let content = ""; let usage = null; let finishReason = null;
    for (const line of text.split("\n")) {
      if (!line.startsWith("data:")) continue;
      const p = line.slice(5).trim(); if (p === "[DONE]") continue;
      try {
        const j = JSON.parse(p);
        const d = j.choices?.[0]?.delta;
        if (j.choices?.[0]?.finish_reason) finishReason = j.choices[0].finish_reason;
        if (d?.content) content += d.content;
        const t = d?.tool_calls?.[0]?.function?.arguments; if (t) content += t;
        if (j.usage) usage = j.usage;
      } catch { /* 半截行 */ }
    }
    return { content, usage, finishReason };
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
  function captureMeta(requestBody) {
    const ctx = { ...als.getStore() };
    const id = `${process.pid}-${String(++n).padStart(6, "0")}`;
    // 发请求或回放前登记。写回回执失败、少传一份或阶段归属漂移都不能被预算统计漏掉。
    ctx.traceRequests?.push({id, stage:ctx.stage ?? null});
    let body = {};
    try { body = JSON.parse(typeof requestBody === "string" ? requestBody : new TextDecoder().decode(requestBody)); } catch { /* 非 JSON */ }
    const t0 = Date.now();
    const meta = { processSession: session, key: ctx.key ?? null, run: ctx.run ?? null, stage: ctx.stage ?? null, t: t0, model: body.model, stream: Boolean(body.stream),
      terminologyCache: globalThis.__cdssTraceTerms?.(),
      task: body.response_format?.json_schema?.name || body.tools?.[0]?.function?.name || null,
      sys: String(body.messages?.[0]?.content || "").slice(0, 160), ...sectionsOf(body.messages) };
    const save = fields => {
      fs.writeFileSync(`${dir}/${id}.json`, JSON.stringify({ ...meta, ms:Date.now()-t0, ...fields }), { mode:0o600, flag:"wx" });
      if (meta.stage === "prescribe" && fields.status === 200 && !fields.failed && !fields.replay &&
          ["stop","tool_calls"].includes(fields.finishReason) && typeof fields.content === "string" && fields.content) {
        drafts.set(id,createHash("sha256").update(fields.content).digest("hex"));
      }
    };
    // 取到响应头时立即计数，不能等流读完，否则会漏掉流内的解析、核验和补写。
    const markResponse = () => {
      if (!ctx.requestStartCpu) return;
      const delta = process.cpuUsage(ctx.requestStartCpu);
      meta.stageCpuToHeadersUs = delta.user + delta.system;
    };
    return { save, markResponse };
  }
  // 热回放的原文也要进 G5。G7 的网络账只数真正发出的请求。
  channel("cdss.audit.model-replay").subscribe(({body, text}) => {
    if (!als.getStore()) return;
    captureMeta(body).save({ status: 200, replay: true, ...assemble(text) });
  });
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input?.url || String(input);
    if (!/chat\/completions/.test(url) || !init?.body) return real(input, init);
    const { save, markResponse } = captureMeta(init.body);
    let res;
    try {
      res = await real(input, init);
    } catch (error) {
      save({ status: 0, failed: true });
      throw error;
    }
    markResponse();
    const capture = res.clone().text().then((t) => {
      save({ status: res.status, ...assemble(t) });
    }, () => save({ status: res.status, failed: true }));
    pending.add(capture);
    capture.then(() => pending.delete(capture), () => { process.exitCode = 1; });
    return res;
  };
}
