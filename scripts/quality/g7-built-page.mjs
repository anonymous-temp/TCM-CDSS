// Read the webpack App Router manifests as data. Do not execute files from a build.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const limit = 512 * 1024;
export function builtDoctorPages(nextDir) {
  const root = realpathSync(nextDir);
  function read(name) {
    const file = path.join(root, name);
    assert.equal(realpathSync(file), file, "unexpected symlink in build");
    assert.ok(statSync(file).isFile(), name);
    return readFileSync(file);
  }
  const buildId = read("BUILD_ID").toString().trim();
  assert.ok(buildId);
  const lazy = JSON.parse(read("react-loadable-manifest.json"));
  assert.ok(lazy && typeof lazy === "object" && !Array.isArray(lazy));
  const pages = {};
  // The framework's root runtime is shared. Count all chunks declared by client
  // references, including layout, npm dependencies and async code, once per route.
  for (const page of ["/page","/diagnosis/page"]) {
    const raw = read("server/app"+page+"_client-reference-manifest.js").toString().trim();
    const prefix = 'globalThis.__RSC_MANIFEST=(globalThis.__RSC_MANIFEST||{});globalThis.__RSC_MANIFEST['+JSON.stringify(page)+']=';
    assert.ok(raw.startsWith(prefix) && raw.endsWith(";"), "unexpected client reference manifest");
    const {clientModules} = JSON.parse(raw.slice(prefix.length,-1));
    const doctor = Object.entries(clientModules).filter(([name])=>name.endsWith("/src/app/diagnosis/DiagnosisClient.tsx"));
    assert.equal(doctor.length,1,"missing or ambiguous doctor entry");
    const chunks = new Map();
    function count(name) {
      assert.equal(typeof name,"string");
      assert.match(name,/^static\/chunks\/(?:[\w-]+\/)*[\w.-]+\.js$/u);
      if (chunks.has(name)) return;
      const bytes = read(name);
      assert.ok(bytes.length>0,"empty client script");
      chunks.set(name,{name,bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")});
    }
    for (const {chunks:refs} of Object.values(clientModules)) {
      assert.ok(Array.isArray(refs) && refs.length%2===0);
      for(let i=1;i<refs.length;i+=2) count(refs[i]);
    }
    const own = doctor[0][1].chunks;
    assert.ok(own.some((name,i)=> i%2 && name.startsWith("static/chunks/app"+page+"-")), "missing doctor page chunk");
    for(const {files} of Object.values(lazy)) {
      assert.ok(Array.isArray(files));
      for(const name of files) if(!name.endsWith(".css")) count(name);
    }
    const scripts = [...chunks.values()].sort((a,b)=>a.name.localeCompare(b.name));
    const bytes = scripts.reduce((total,entry)=>total+entry.bytes,0);
    pages[page] = {bytes,withinBudget:bytes<=limit,scripts};
  }
  return {kind:"next-webpack-client-references",buildId,limit,pages,
    withinBudget:Object.values(pages).every(p=>p.withinBudget)};
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const result = builtDoctorPages(process.argv[2] || ".next");
  console.log(JSON.stringify(result));
  if (process.argv.includes("--strict") && !result.withinBudget) process.exitCode=1;
}
