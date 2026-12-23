#!/usr/bin/env node
/**
 * 决策模型影子对照的离线统计（第一一五轮）：从标准输入读容器日志，按环节汇总影子与现行结论的一致率、分歧方向、「判不了」比例，
 * 以及决策模型调用本身的次数和耗时。只输出计数，不输出任何日志原文。
 *
 *   docker logs <容器> 2>&1 | node scripts/audit/decision-shadow-agreement.mjs [--json]
 *
 * 同一环节的题目改过（指纹变了）时分开统计，不把两版题目的一致率混在一起。
 */
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const SHADOW = "[tcm-cdss:telemetry] decision_shadow ";
const CALL = "[tcm-cdss:telemetry] decision_model ";
/** A 类题（使用注意）按「适用」概率扫几档门槛，看切换时召回与误报。 */
const THRESHOLDS = [0.5, 0.6, 0.7, 0.8, 0.9];

function parseAfter(line, marker) {
  const at = line.indexOf(marker);
  if (at < 0) return undefined;
  try { return JSON.parse(line.slice(at + marker.length).trim()); } catch { return null; }
}

const bump = (map, key, by = 1) => { map[key] = (map[key] || 0) + by; };

export function summarize(lines) {
  const shadows = new Map();
  const calls = new Map();
  let unreadable = 0;
  for (const line of lines) {
    const shadow = parseAfter(line, SHADOW);
    if (shadow === null) unreadable += 1;
    if (shadow) {
      const key = `${shadow.task}@${shadow.template}`;
      let group = shadows.get(key);
      if (!group) shadows.set(key, group = { task: shadow.task, template: shadow.template, total: 0, answered: 0, agree: 0, unsure: 0,
        unanswered: {}, pairs: {}, seen: new Set(), duplicates: 0, thresholds: {} });
      const item = shadow.item ? `${shadow.item}|${shadow.current}` : undefined;
      if (item && group.seen.has(item)) { group.duplicates += 1; continue; }
      if (item) group.seen.add(item);
      group.total += 1;
      if (!shadow.probabilities || !shadow.top) { bump(group.unanswered, shadow.reason || "unknown"); continue; }
      group.answered += 1;
      if (shadow.top === shadow.current) group.agree += 1;
      if (shadow.top === "unsure") group.unsure += 1;
      bump(group.pairs, `${shadow.current}->${shadow.top}`);
      if (typeof shadow.probabilities.applies === "number") {
        for (const threshold of THRESHOLDS) {
          if (shadow.probabilities.applies >= threshold) bump(group.thresholds, `${shadow.current}>=${threshold}`);
          bump(group.thresholds, `${shadow.current}:n@${threshold}`);
        }
      }
      continue;
    }
    const call = parseAfter(line, CALL);
    if (call) {
      let group = calls.get(call.task);
      if (!group) calls.set(call.task, group = { task: call.task, calls: 0, cached: 0, failed: {}, ms: [] });
      group.calls += 1;
      if (call.cached) group.cached += 1;
      if (call.reason) bump(group.failed, call.reason);
      else if (typeof call.ms === "number" && !call.cached) group.ms.push(call.ms);
    }
  }
  const percentile = (values, q) => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * q) - 1))];
  };
  return {
    unreadableShadowLines: unreadable,
    shadow: [...shadows.values()].sort((a, b) => a.task.localeCompare(b.task)).map((group) => {
      const from = (current) => Object.entries(group.pairs).filter(([key]) => key.startsWith(`${current}->`)).reduce((sum, [, n]) => sum + n, 0);
      const currents = [...new Set(Object.keys(group.pairs).map((key) => key.split("->")[0]))].sort();
      return {
        task: group.task, template: group.template, total: group.total, duplicates: group.duplicates, answered: group.answered,
        unanswered: group.unanswered, agree: group.agree, unsure: group.unsure,
        // 分歧方向：现行说 X 时影子给出别的结论各多少（分母是该现行结论的已答条数）。
        divergence: currents.map((current) => ({
          current, answered: from(current),
          shadow: Object.fromEntries(Object.entries(group.pairs).filter(([key]) => key.startsWith(`${current}->`)).map(([key, n]) => [key.split("->")[1], n])),
        })),
        ...(Object.keys(group.thresholds).length ? {
          appliesAtThreshold: THRESHOLDS.map((threshold) => ({
            threshold,
            byCurrent: Object.fromEntries(currents.map((current) => [current, `${group.thresholds[`${current}>=${threshold}`] || 0}/${group.thresholds[`${current}:n@${threshold}`] || 0}`])),
          })),
        } : {}),
      };
    }),
    calls: [...calls.values()].sort((a, b) => a.task.localeCompare(b.task)).map((group) => ({
      task: group.task, calls: group.calls, cached: group.cached, failed: group.failed, p50ms: percentile(group.ms, 0.5), p90ms: percentile(group.ms, 0.9),
    })),
  };
}

const rate = (part, whole) => whole ? `${part}/${whole}（${(100 * part / whole).toFixed(1)}%）` : `${part}/0`;

export function render(summary) {
  const out = [];
  if (summary.unreadableShadowLines) out.push(`读不出的影子行：${summary.unreadableShadowLines}`);
  if (!summary.shadow.length) out.push("日志里没有影子对照记录（decision_shadow）。");
  for (const group of summary.shadow) {
    out.push(`\n== ${group.task}（题目指纹 ${group.template}）==`);
    out.push(`  条数 ${group.total}（另有重复 ${group.duplicates}），已答 ${group.answered}，一致 ${rate(group.agree, group.answered)}，判不了 ${rate(group.unsure, group.answered)}`);
    if (Object.keys(group.unanswered).length) out.push(`  未答：${Object.entries(group.unanswered).map(([reason, n]) => `${reason} ${n}`).join("，")}`);
    for (const row of group.divergence) {
      out.push(`  现行「${row.current}」${row.answered} 条 → 影子：${Object.entries(row.shadow).map(([top, n]) => `${top} ${rate(n, row.answered)}`).join("，")}`);
    }
    for (const row of group.appliesAtThreshold || []) {
      out.push(`  适用概率≥${row.threshold}：${Object.entries(row.byCurrent).map(([current, value]) => `现行 ${current} ${value}`).join("；")}`);
    }
  }
  if (summary.calls.length) {
    out.push("\n== 决策模型调用 ==");
    for (const group of summary.calls) {
      const failed = Object.entries(group.failed).map(([reason, n]) => `${reason} ${n}`).join("，") || "无";
      out.push(`  ${group.task}：${group.calls} 次（记忆回放 ${group.cached}），失败 ${failed}，p50 ${group.p50ms ?? "-"}ms，p90 ${group.p90ms ?? "-"}ms`);
    }
  }
  return out.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const lines = [];
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (line.includes("[tcm-cdss:telemetry] decision_")) lines.push(line);
  }
  const summary = summarize(lines);
  console.log(process.argv.includes("--json") ? JSON.stringify(summary, null, 2) : render(summary));
}
