// Nonproduction diagnostic: classify exceptions without messages, paths or keys.
import fs from "node:fs";
import crypto from "node:crypto";
import assert from "node:assert/strict";
const target =
    "src/test/ingestion/recovery-gmail-selected-pending-intent-native.test.ts",
  base = ".cache/debug/pending-error-kind";
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
if (process.argv[2] === "prepare") {
  assert(!fs.existsSync(base), "Reconcile existing diagnostic originals");
  fs.mkdirSync(base, { recursive: true });
  const bytes = fs.readFileSync(target);
  fs.writeFileSync(base + "/original.bin", bytes);
  fs.writeFileSync(
    base + "/manifest.json",
    JSON.stringify({ target, sha256: sha(bytes) })
  );
  const needle = "console.error(code);process.exitCode=1;",
    source = bytes.toString("utf8");
  const count = source.split(needle).length - 1;
  assert(count >= 2 && count <= 4);
  const replacement =
    "console.error(code);" +
    String.raw`const frames=String(e?.stack||"").split(String.fromCharCode(10)).slice(1,6).map(frame=>{const m=frame.match(/([a-z0-9-]+[.]js):([0-9]+):([0-9]+)/);return m?{file:m[1],line:Number(m[2]),column:Number(m[3])}:null;}).filter(Boolean);console.error(JSON.stringify({diagnostic:"SELECTED_LOAD_CHILD_ERROR_KIND",name:typeof e?.name==="string"&&/^[A-Za-z0-9_]{1,64}$/.test(e.name)?e.name:null,code:typeof e?.code==="string"&&/^[A-Z0-9_]{1,80}$/.test(e.code)?e.code:null,sqliteErrcode:Number.isSafeInteger(e?.errcode)?e.errcode:null,frames}));process.exitCode=1;`;
  fs.writeFileSync(target, source.replaceAll(needle, replacement));
  console.log(
    "Prepared " +
      count +
      " public-safe child error classifiers; assertions and guards unchanged"
  );
} else if (process.argv[2] === "restore") {
  const manifest = JSON.parse(fs.readFileSync(base + "/manifest.json", "utf8")),
    bytes = fs.readFileSync(base + "/original.bin");
  assert.equal(manifest.target, target);
  assert.equal(sha(bytes), manifest.sha256);
  fs.writeFileSync(target, bytes);
  assert.equal(sha(fs.readFileSync(target)), manifest.sha256);
  console.log("Restored exact original pending-intent test bytes");
} else throw Error("Use prepare or restore");
