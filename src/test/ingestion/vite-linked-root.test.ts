import { spawn, spawnSync } from "node:child_process";
import {
  lstatSync,
  mkdtempSync,
  realpathSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { expect, it } from "vitest";

it("serves executable entry JavaScript through a linked checkout", async () => {
  const root = realpathSync(process.cwd());
  const directory = mkdtempSync(
    join(realpathSync(tmpdir()), "zivv-vite-root-")
  );
  const linkedRoot = join(directory, "checkout");
  symlinkSync(
    root,
    linkedRoot,
    process.platform === "win32" ? "junction" : "dir"
  );
  const inherited = new Set([
    "PATH",
    "SYSTEMROOT",
    "COMSPEC",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "LOCALAPPDATA",
    "HOME",
  ]);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      inherited.has(key.toUpperCase())
    )
  );
  const child = spawn(
    process.execPath,
    [
      realpathSync(join(root, "node_modules/vite/bin/vite.js")),
      "--config",
      join(linkedRoot, "vite.config.ts"),
      "--host",
      "127.0.0.1",
      "--port",
      "0",
    ],
    {
      cwd: linkedRoot,
      env: { ...env, NODE_ENV: "development", ZIVV_BASE_PATH: "/" },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    }
  );
  const closed = new Promise<void>((resolve) =>
    child.once("close", () => resolve())
  );
  let output = "";
  try {
    const port = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Linked Vite did not become ready")),
        20_000
      );
      const consume = (bytes: Buffer) => {
        output = (output + bytes.toString("utf8")).slice(-16_384);
        const match = /http:\/\/127\.0\.0\.1:(\d+)\//.exec(
          output.replace(/\x1b\[[0-9;]*m/g, "")
        );
        if (match) {
          clearTimeout(timer);
          resolve(Number(match[1]));
        }
      };
      child.stdout.on("data", consume);
      child.stderr.on("data", consume);
      child.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once("exit", () => {
        clearTimeout(timer);
        reject(new Error("Linked Vite exited before readiness"));
      });
    });
    const response = await fetch(`http://127.0.0.1:${port}/src/main.tsx`, {
      headers: { accept: "application/javascript" },
      signal: AbortSignal.timeout(20_000),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/javascript/);
    const parsed = spawnSync(
      process.execPath,
      ["--input-type=module", "--check"],
      {
        input: await response.text(),
        encoding: "utf8",
        windowsHide: true,
        timeout: 5_000,
      }
    );
    expect(parsed.error).toBeUndefined();
    expect(
      parsed.status,
      "The linked entry must be transformed JavaScript: " + parsed.stderr
    ).toBe(0);
  } finally {
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      if (process.platform === "win32")
        spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
          windowsHide: true,
          stdio: "ignore",
          timeout: 5_000,
        });
      else child.kill("SIGTERM");
    }
    // taskkill may report a child that has just exited. The close event, not
    // that command's status, proves the owned process is gone before unlinking.
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Linked Vite did not stop")),
        5_000
      );
      closed.then(() => {
        clearTimeout(timer);
        resolve();
      }, reject);
    });
    expect(realpathSync(linkedRoot)).toBe(root);
    expect(lstatSync(linkedRoot).isSymbolicLink()).toBe(true);
    if (process.platform === "win32") rmdirSync(linkedRoot);
    else unlinkSync(linkedRoot);
    const actual = realpathSync(directory);
    expect(dirname(actual)).toBe(realpathSync(tmpdir()));
    expect(basename(actual)).toMatch(/^zivv-vite-root-/);
    rmSync(actual, { recursive: true, force: true });
  }
}, 60_000);
