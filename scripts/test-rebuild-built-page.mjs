import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtDoctorPages } from "./quality/g7-built-page.mjs";

const next = mkdtempSync(join(tmpdir(),"cdss-page-manifest-"));
const put = (name,data)=>writeFileSync(join(next,name),data);
function manifest(page, vendor, module="DiagnosisClient") {
  const entry = "static/chunks/app"+page+"-fixture.js";
  put(entry,"1");
  const data = {clientModules:{
    ["/test/src/app/diagnosis/"+module+".tsx"]:{chunks:["v",vendor,"a",entry]},
    "/test/src/app/globals.css":{chunks:["v",vendor,"l","static/chunks/layout.js"]},
  }};
  put("server/app"+page+"_client-reference-manifest.js",
    'globalThis.__RSC_MANIFEST=(globalThis.__RSC_MANIFEST||{});globalThis.__RSC_MANIFEST['+JSON.stringify(page)+']='+JSON.stringify(data)+';');
}
try {
  for(const name of ["server/app/diagnosis","static/chunks/app/diagnosis"]) mkdirSync(join(next,name),{recursive:true});
  put("BUILD_ID","fixture");
  put("react-loadable-manifest.json","{}");
  put("static/chunks/layout.js","1");
  const chunk = "static/chunks/vendor.js";
  for(const p of ["/page","/diagnosis/page"]) manifest(p,chunk);
  put(chunk,Buffer.alloc(524286));
  const boundary = builtDoctorPages(next);
  assert.equal(boundary.pages["/diagnosis/page"].bytes,524288);
  assert.equal(boundary.withinBudget,true);
  put("static/chunks/lazy.js","1");
  put("react-loadable-manifest.json",JSON.stringify({x:{files:["static/chunks/lazy.js"]}}));
  assert.equal(builtDoctorPages(next).withinBudget,false);
  manifest("/page",chunk,"Wrong");
  assert.throws(()=>builtDoctorPages(next),/doctor entry/);
  manifest("/page","static/chunks/../vendor.js");
  assert.throws(()=>builtDoctorPages(next),/match/);
  manifest("/page","static/chunks/missing.js");
  assert.throws(()=>builtDoctorPages(next),/ENOENT/);
  put("server/app/page_client-reference-manifest.js","process.exit(0);");
  assert.throws(()=>builtDoctorPages(next),/unexpected client reference/);
  console.log("Next build manifest controls passed");
} finally {
  rmSync(next,{recursive:true,force:true});
}
