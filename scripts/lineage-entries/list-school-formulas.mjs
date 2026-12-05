import fs from "node:fs";
import path from "node:path";

const data = "src/data";
const registry = "scripts/lineage-entries/registry";
const read = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const catalog = read(data + "/tcm-formula-governed-catalog.json").entries;
const originals = read(data + "/tcm-formula-original-compositions.source.json").rows;
const works = ["works", "works-web"].flatMap((file) => read(registry + "/" + file + ".json").works);
const rows = [];
const compilableEntries = {};
const catalogIds = new Map(catalog.map(row => [row.id, row]));
const reportDir = process.argv[2] ?? "/var/tmp/r1094/reports";
const corpus = "中医补充数据/TCM-Ancient-Books-master";
const localFiles = fs.readdirSync(corpus);
const baseName = name => name.split(/〔|（《/)[0];
const explicitBooks = {"脾胃论":["半夏白术天麻汤"],"兰室秘藏":["滋肾丸","滋肾通关丸"]};
const priority = "姜桂汤 桂枝龙骨牡蛎汤 一加减正气散 五汁饮 橘皮枳术丸 莲心散 补水汤 滋肾丸 润肠丸 清暑益气汤 升阳散火汤 半夏白术天麻汤 五君子煎".split(" ");
for (const file of fs.readdirSync(data + "/lineage-entries").filter(f => f.endsWith(".json") && f !== "manifest.json")) {
  const {lineage, entries} = read(data + "/lineage-entries/" + file);
  const names = new Map();
  const formulas = entries.filter(e => e.aspect === "方证");
  compilableEntries[lineage] = formulas.filter(entry => entry.formulas.some(formula => {
    const row = catalogIds.get(formula.catalogId);
    if (row) return row.doseCompilationEligible;
    const books = formula.book ? [formula.book] : [...new Set(entry.positions.map(p => p.book))];
    return catalog.some(r => r.name === formula.name && r.doseCompilationEligible &&
      books.some(book => r.source?.includes("《" + book + "》")));
  })).length;
  for (const entry of formulas) {
    for (const formula of entry.formulas) {
      for (const name of new Set([formula.name, ...(formula.written ?? [])])) {
        if (!names.has(name)) names.set(name, new Set());
        names.get(name).add(entry);
      }
    }
  }
  for (const work of works.filter(w => w.lineages.includes(lineage))) {
    const book = work.title;
    const local = localFiles.find(f => f === path.basename(work.edition.ref) || f.endsWith("-" + book + ".txt"));
    const cleanWeb = path.join("/var/tmp/r1094/corpus-clean/web", book + ".txt");
    const source = local ? path.join(corpus, local) : fs.existsSync(cleanWeb) ? cleanWeb : work.edition.ref;
    if (!fs.existsSync(source)) throw new Error(source);
    const lines = new TextDecoder(local ? "gb18030" : work.edition.encoding).decode(fs.readFileSync(source)).split(/\r?\n/);
    const seen = new Set();
    const heading = /^(?:<篇名>|\\x)([^\\（(]*?)(?:\\x|$)/;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      const label = (line.match(heading)?.[1] ?? line).trim();
      const name = names.has(label) ? label : label.replace(/方$/, "");
      const method = book === "时病论" && /^[\p{Script=Han}]{2,12}法$/u.test(name);
      if ((!names.has(name) && !explicitBooks[book]?.includes(name) && !method) || seen.has(name) || /方在|方见|见前|见上/.test(line)) continue;
      let body = "";
      for (const next of lines.slice(i + 1, i + 15)) {
        if (/^\s*(<目录>|<篇名>|\\x)/.test(next) || names.has(next.trim())) break;
        body += next.trim() + "\n";
      }
      if (!/[两钱分升盏枚斤厘][）)\s，、]|水煎|煎服|水[一二三四五六七八九]|和匀凉服|上为|为末|研末/.test(body)) continue;
      seen.add(name);
      const relevant = [...(names.get(name) ?? [])];
      const positions = relevant.flatMap(e => e.positions).filter(p => p.book === book);
      const refs = catalog.filter(r => r.name === name || r.aliases.includes(name) || baseName(r.name) === name);
      const originalBooks = [...new Set(originals.filter(r => baseName(r.name) === name || r.aliases?.includes(name)).map(r => r.book))];
      const catalogSources = refs.map(r => ({name:r.name, source:r.source, id:r.id}));
      rows.push({lineage, name, book, category:method ? "时病论成法" : "方剂", entryIds:relevant.map(e => e.id),
        positionCount:positions.length, hasRecognition:positions.some(p => p.part === "识证"),
        originalBooks, originalStatus:originalBooks.includes(book) ? "同书" : originalBooks.length ? "他书" : "无",
        catalogSources, catalogStatus:refs.length > 1 ? "同名多条" : refs.some(r => r.source?.includes("《" + book + "》")) ? "同书" : refs.length ? "他书" : "无", file:source, line:i + 1});
    }
  }
}
const report = {summary:{catalog:catalog.length, lockable:catalog.filter(r => r.identityLockEligible).length,
  compilable:catalog.filter(r => r.doseCompilationEligible).length, compilableEntries},
  missingPriority:priority.filter(n => !rows.some(r => r.name === n)), candidates:rows};
fs.writeFileSync(path.join(reportDir, "K-candidates.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report.summary), rows.length, report.missingPriority);
