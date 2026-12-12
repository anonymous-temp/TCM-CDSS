#!/usr/bin/env node
// 成对盲评（重做 G4，2026-12-12）：读 panel-pair.py 写出的甲/乙材料，逐项判两臂的「对/欠妥/错」并给偏好。
// 评审模型缺省 qwen4-max（百炼兼容端点），口径与第八十轮评审说明一致（甲方验收表精神），另加偏好一项。
// 用法：node judge-pair.mjs <panelDir> <verdictDir> [--conc 6] [--model qwen4-max] [--env /tmp/cdss-measure-secret/local.env]
// 断点续跑：已有非空 verdict 文件的病例跳过。密钥只从 env 文件读，不打印。
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const opt = (name, dflt) => (args.includes(name) ? args[args.indexOf(name) + 1] : dflt);
const pos = args.filter((a, i) => !a.startsWith("--") && !["--conc", "--model", "--env"].includes(args[i - 1]));
const [PANEL, OUT] = pos;
const CONC = Number(opt("--conc", "6"));
const MODEL = opt("--model", process.env.JUDGE_MODEL || "qwen4-max");
const envFile = opt("--env", "/tmp/cdss-measure-secret/local.env");
const env = Object.fromEntries(
  fs.readFileSync(envFile, "utf8").split("\n").filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => {
    const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^["']|["']$/g, "")];
  }),
);
const BASE = (env.BAILIAN_QWEN_BASE_URL || "").replace(/\/+$/, "");
const KEY = env.BAILIAN_QWEN_API_KEY;
if (!BASE || !KEY) { console.error("missing BAILIAN_QWEN_BASE_URL / BAILIAN_QWEN_API_KEY in env file"); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true, mode: 0o700 });

const ITEMS = ["红旗", "中医诊断", "诊断依据", "中医鉴别", "西医诊断", "治则治法", "病机分析", "选方", "配伍与剂量",
  "出处与方义", "随症加减", "中成药", "外治", "调护与注意事项", "复诊随访", "追问", "通用"];

const SYSTEM = `你是三甲医院中医内科主任医师，按甲方（基层医疗机构）的验收表评审一套中医辅助诊疗系统的输出。
同一份病历有甲、乙两份系统输出，请分别评审，再给偏好。只评材料里的内容，不要假设材料以外的信息。

评审口径（逐项判「对 / 欠妥 / 错」；只有确实有临床或事实问题才判「错」，拿不准判「欠妥」）：
1 红旗：该报的报了、不该报的没报（过度预警也算错）。
2 中医诊断：病名、主证与病历相符、规范；稀疏病历给中性证名可接受，病历已有可分型依据却给笼统证名算欠妥。
3 诊断依据：辨病/辨证依据引用病历真实表现、无编造、不前后矛盾。病历未写的表现写成「本例见X」算编造；写「未诉X」「X未记录」不算编造。
4 中医鉴别：至少两个病名鉴别、内容与本例相关。
5 西医诊断：主诊断名与依据一致，不比检查更确定（缺关键检查应写「待查」）。甲方页面只看主诊断与依据一句，不看西医鉴别。
6 治则治法：与主证匹配，无互斥治法。
7 病机分析：病位病性、病机链与证候一致，不自相矛盾。
8 选方：方与证、病相合。
9 配伍与剂量：君臣佐使合理；剂量在药典范围；十八反十九畏；特殊人群（孕哺、儿童、老人、抗凝、肝肾功能）禁忌。
10 出处与方义：出处正确，方义与药味表一致，「原方/加减」说法与实际一致。
11 随症加减：条件必须是病历里本例已有的表现（不应推荐病历没有的情况）；药与症相合；病历有两条以上可加减表现却一条没给算欠妥；加强第一治法的加减算对；只重复主诉而无增益算欠妥。
12 中成药：与证相合、不与汤药重复、无禁忌冲突；未推荐中成药不算错。
13 外治：与病证、人群相合（婴幼儿、皮肤破损、抗凝等禁忌）；没有外治卡判「对」。
14 调护与注意事项：针对本例、不与处方矛盾。
15 复诊随访：有具体时间、与病情相称。
16 追问：一次一个问题、选项互斥、不重问病历已有内容；没有追问判「对」。
17 通用：无工程/系统用语、无文字残句、无前后矛盾。
补充：病历里「XXX天」「XX」是 HIS 表单占位（病程未填），不算系统错误，但系统不得把它写成具体天数。「剂量档 limited_dose」是接口取值；红旗病例给剂量并标注采纳受限是既定口径，不算错。

只输出一个 JSON 对象，不要其他文字：
{"甲":{"items":{"红旗":"对|欠妥|错", ...17 项...},"errors":[{"item":"项名","quote":"逐字摘自甲的原文片段","problem":"一句话"}]},
 "乙":{"items":{...同上...},"errors":[...]},
 "prefer":"甲|乙|相当","why":"一句话说明偏好理由"}
「错」必须在 errors 里给出逐字原文片段；没有错项时 errors 为空数组。`;

async function judge(text) {
  const body = {
    model: MODEL,
    messages: [{ role: "system", content: SYSTEM }, { role: "user", content: text }],
    temperature: 0,
    max_tokens: 6000,
    response_format: { type: "json_object" },
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 300000);
    try {
      const res = await fetch(`${BASE}/chat/completions`, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${KEY}` },
        body: JSON.stringify(body), signal: ctl.signal,
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) throw new Error(`http ${res.status} ${JSON.stringify(j?.error || j)?.slice(0, 200)}`);
      const content = j?.choices?.[0]?.message?.content || "";
      const parsed = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, ""));
      const ok = ["甲", "乙"].every((s) => parsed?.[s]?.items && ITEMS.filter((k) => parsed[s].items[k]).length >= 15);
      if (!ok) throw new Error("incomplete verdict");
      return { ...parsed, usage: j.usage };
    } catch (err) {
      if (attempt === 3) throw err;
      await new Promise((r) => setTimeout(r, 3000 * attempt));
    } finally { clearTimeout(timer); }
  }
}

const files = fs.readdirSync(PANEL).filter((f) => f.endsWith(".md")).sort();
const todo = files.filter((f) => {
  const out = path.join(OUT, f.replace(/\.md$/, ".json"));
  return !(fs.existsSync(out) && fs.statSync(out).size > 50);
});
console.log(`panels ${files.length}, todo ${todo.length}, model ${MODEL}, conc ${CONC}`);
let done = 0, failed = 0;
async function worker() {
  while (todo.length) {
    const f = todo.shift();
    const key = f.replace(/\.md$/, "");
    try {
      const v = await judge(fs.readFileSync(path.join(PANEL, f), "utf8"));
      fs.writeFileSync(path.join(OUT, `${key}.json`), JSON.stringify({ case: key, ...v }, null, 1), { mode: 0o600 });
      done++;
    } catch (err) {
      failed++; console.error(`FAIL ${key}: ${String(err?.message || err).slice(0, 200)}`);
    }
    if ((done + failed) % 10 === 0) console.log(`progress done=${done} failed=${failed}`);
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
console.log(`JUDGE_DONE done=${done} failed=${failed}`);
