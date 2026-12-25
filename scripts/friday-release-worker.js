#!/usr/bin/env node
import {
  readFridayReleaseWorkerInput,
  runFridayReleaseWorker,
} from "../dist/lib/ingestion/friday-release-supervised.js";

let frame;
try {
  if (process.stdin.isTTY || process.argv.length !== 2)
    throw Error("FRIDAY_RELEASE_WORKER_INPUT_INVALID");
  frame = await readFridayReleaseWorkerInput(process.stdin);
  console.log(JSON.stringify(await runFridayReleaseWorker(frame)));
} catch {
  console.error(
    JSON.stringify({ releaseError: "FRIDAY_RELEASE_WORKER_FAILED" })
  );
  process.exitCode = 1;
} finally {
  frame?.fill(0);
}
