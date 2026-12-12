// [DEBUG-dec11-native-guard] Disposable-fixture diagnostics only; restore exact bytes after the run.
import fs from "node:fs";

import crypto from "node:crypto";
const base = ".cache/debug/native-guard-originals";
const mode = process.argv[2];
if (mode === "restore") {
  const manifest = JSON.parse(fs.readFileSync(base + "/manifest.json", "utf8"));
  for (const file of manifest) {
    const bytes = fs.readFileSync(base + "/" + file.backup);
    if (crypto.createHash("sha256").update(bytes).digest("hex") !== file.sha256)
      throw Error("Backup mismatch");
    fs.writeFileSync(file.path, bytes);
  }
  console.log("Restored " + manifest.length + " exact diagnostic originals");
} else if (mode === "prepare") {
  if (fs.existsSync(base))
    throw Error("Reconcile existing diagnostic originals first");
  fs.mkdirSync(base, { recursive: true });
  const manifest = [];
  function edit(file, mutate) {
    const bytes = fs.readFileSync(file);
    const text = bytes.toString("utf8");
    const next = mutate(text);
    if (next === text) throw Error("No instrumentation match: " + file);
    const backup = manifest.length + ".bin";
    fs.writeFileSync(base + "/" + backup, bytes);
    manifest.push({
      path: file,
      backup,
      sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
    });
    fs.writeFileSync(
      base + "/manifest.json",
      JSON.stringify(manifest, null, 2)
    );
    fs.writeFileSync(file, next);
  }
  edit("dist/lib/ingestion/recovery-gmail-selected-load-executor.js", (s) =>
    s
      .replace(
        "function fail() {",
        'function fail() {\n    const debugFrames=[...new Error().stack.matchAll(/recovery-gmail-selected-load-executor\\.js:(\\d+):/g)];\n    console.error("[DEBUG-dec11-native-guard] EXECUTOR_CALL_"+(debugFrames[1]?.[1]??"UNKNOWN"));'
      )
      .replace(
        "if (!scope.active || now < (scope.notBefore ?? 0) || now >= scope.deadline)\n            fail();",
        'if (!scope.active || now < (scope.notBefore ?? 0) || now >= scope.deadline) {\n            console.error("[DEBUG-dec11-native-guard] CURRENT_"+(!scope.active?"INACTIVE":now<(scope.notBefore??0)?"NOT_BEFORE":"EXPIRED"));\n            fail();\n        }'
      )
  );
  for (const file of [
    "sqlite-store.js",
    "weekly-import-runner.js",
    "weekly-run-journal.js",
  ])
    edit("dist/lib/ingestion/" + file, (s) =>
      s.replace(
        /throw (?:new )?Error\("RECOVERY_GMAIL_SELECTED_LOAD_SCOPE_EXCEEDED"\);/g,
        '{ console.error("[DEBUG-dec11-native-guard] ' +
          file.replace(".js", "").replaceAll("-", "_").toUpperCase() +
          '"); throw Error("RECOVERY_GMAIL_SELECTED_LOAD_SCOPE_EXCEEDED"); }'
      )
    );
  edit("dist/lib/ingestion/recovery-gmail-selected-load-launcher.js", (s) =>
    s.replace(
      'const text = result.stderr.toString("utf8");',
      'const text = result.stderr.toString("utf8");\n            for(const label of text.match(/\\[DEBUG-dec11-native-guard\\] [A-Z0-9_]+/g)??[])console.error(label);'
    )
  );
  edit(
    "src/test/ingestion/recovery-gmail-selected-load-next-operator-native.test.ts",
    (s) =>
      s.replace(
        "const elapsed = Math.round(performance.now() - started);",
        'const elapsed = Math.round(performance.now() - started);\n      console.error("[DEBUG-dec11-native-guard] COMMAND",command,"MS",elapsed,"STATUS",result.status);\n      if(result.status!==0)for(const label of result.stderr.match(/\\[DEBUG-dec11-native-guard\\] [A-Z0-9_]+/g)??[])console.error(label);'
      )
  );
  fs.writeFileSync(base + "/manifest.json", JSON.stringify(manifest, null, 2));
  console.log(
    "Instrumented " +
      manifest.length +
      " disposable diagnostic files; guards and assertions unchanged"
  );
} else throw Error("Use prepare or restore");
