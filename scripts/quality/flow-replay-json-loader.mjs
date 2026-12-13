import { gzipSync } from "node:zlib";

export default function compressJson(source) {
  const packed = gzipSync(source, { level: 3 }).toString("base64");
  return `module.exports = JSON.parse(require("node:zlib").gunzipSync(Buffer.from("${packed}", "base64")).toString("utf8"));`;
}
