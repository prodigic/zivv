import { createServer } from "node:http";
import { mkdirSync, existsSync, readFileSync, lstatSync } from "node:fs";
import { join, extname } from "node:path";
import type { Browser, BrowserContext } from "playwright";
import type { ReleaseCandidate } from "./release-candidate.js";
import { canonicalJson } from "./sqlite-store.js";
import { sha256 } from "./steve-preflight.js";
import { writeDurableFile } from "./encrypted-backup.js";
import { resolvePrivateCandidateDirectory } from "./private-artifacts.js";

interface DraftReceipt {
  schemaVersion: 1;
  candidateId: string;
  manifestSha256: string;
  renderAtEpochMs: number;
  exports: { slug: string; sha256: string; bytes: number }[];
}

function regular(path: string): Buffer {
  const stat = lstatSync(path);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.nlink !== 1 ||
    stat.size > 2_000_000
  )
    throw Error("FRIDAY_DRAFT_FILE_INVALID");
  return readFileSync(path);
}

/** Capture only the verified local application. Never opens or submits to Reddit. */
export async function captureFridayReleaseDrafts(input: {
  operatorDirectory: string;
  runId: string;
  candidate: ReleaseCandidate;
  files: ReadonlyMap<string, Buffer>;
  browserExecutable: string;
}) {
  const { candidate, files } = input;
  if (
    !/^[a-f0-9]{64}$/.test(input.runId) ||
    !/^[a-f0-9]{64}$/.test(candidate.candidateId) ||
    candidate.basePath !== "/zivv/"
  )
    throw Error("FRIDAY_DRAFT_SOURCE_CHANGED");
  const verifyFiles = () => {
    if (
      files.size !== candidate.files.length ||
      candidate.files.some((file) => {
        const bytes = files.get(file.path);
        return (
          !bytes || bytes.length !== file.size || sha256(bytes) !== file.sha256
        );
      })
    )
      throw Error("FRIDAY_DRAFT_SOURCE_CHANGED");
  };
  verifyFiles();
  const manifestBytes = files.get("data/manifest.json");
  if (!manifestBytes || sha256(manifestBytes) !== candidate.manifestSha256)
    throw Error("FRIDAY_DRAFT_SOURCE_CHANGED");
  const manifest = JSON.parse(manifestBytes.toString("utf8")) as {
    processedAt?: unknown;
    weeklyEdition?: { editionId?: unknown };
  };
  if (
    !Number.isSafeInteger(manifest.processedAt) ||
    Number(manifest.processedAt) < 0 ||
    manifest.weeklyEdition?.editionId !== candidate.editionId
  )
    throw Error("FRIDAY_DRAFT_SOURCE_CHANGED");
  const renderAtEpochMs = Number(manifest.processedAt);
  const directory = resolvePrivateCandidateDirectory(
    join(
      input.operatorDirectory,
      "weekly-publication",
      input.runId,
      "newsletters",
      candidate.candidateId
    )
  );
  const receiptPath = join(directory, "receipt.json");
  if (existsSync(receiptPath)) {
    const receipt = JSON.parse(
      regular(receiptPath).toString("utf8")
    ) as DraftReceipt;
    if (
      receipt.schemaVersion !== 1 ||
      receipt.candidateId !== candidate.candidateId ||
      receipt.manifestSha256 !== candidate.manifestSha256 ||
      receipt.renderAtEpochMs !== renderAtEpochMs ||
      receipt.exports?.length !== 2
    )
      throw Error("FRIDAY_DRAFT_RECEIPT_CHANGED");
    for (const [index, slug] of ["sfmusic", "bay-area"].entries()) {
      const record = receipt.exports[index],
        bytes = regular(join(directory, slug + ".md"));
      if (
        record.slug !== slug ||
        record.sha256 !== sha256(bytes) ||
        record.bytes !== bytes.length
      )
        throw Error("FRIDAY_DRAFT_RECEIPT_CHANGED");
    }
    return { receiptSha256: sha256(regular(receiptPath)), directory };
  }
  const types: Record<string, string> = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
  };
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const relative = path.startsWith(candidate.basePath)
      ? path.slice(candidate.basePath.length)
      : "";
    const key = files.has(relative)
      ? relative
      : !extname(relative)
        ? "index.html"
        : "";
    const bytes = files.get(key);
    if (
      !path.startsWith(candidate.basePath) ||
      !["GET", "HEAD"].includes(request.method ?? "") ||
      !bytes
    ) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "Content-Type": types[extname(key)] ?? "application/octet-stream",
      "Cache-Control": "no-store",
    });
    response.end(request.method === "HEAD" ? undefined : bytes);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  let browser: Browser | undefined;
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw Error("FRIDAY_DRAFT_PREVIEW_UNAVAILABLE");
    const origin = "http://127.0.0.1:" + address.port;
    let context: BrowserContext;
    try {
      const { chromium } = await import("playwright");
      browser = await chromium.launch({
        headless: true,
        executablePath: input.browserExecutable,
      });
      context = await browser.newContext({
        timezoneId: "America/Los_Angeles",
        permissions: ["clipboard-read", "clipboard-write"],
      });
    } catch {
      throw Error("FRIDAY_DRAFT_BROWSER_UNAVAILABLE");
    }
    await context.route("**/*", (route) =>
      route
        .request()
        .url()
        .startsWith(origin + "/")
        ? route.continue()
        : route.abort()
    );
    const exports: DraftReceipt["exports"] = [],
      bodies = new Map<string, Buffer>();
    for (const [slug, footer] of [
      ["sfmusic", "https://list.sturgis.me/?region=sf"],
      ["bay-area", "https://list.sturgis.me/"],
    ]) {
      const page = await context.newPage();
      await page.addInitScript((epoch) => {
        const original = Date;
        globalThis.Date = new Proxy(original, {
          construct(target, args, newTarget) {
            return Reflect.construct(
              target,
              args.length ? args : [epoch],
              newTarget
            );
          },
          apply() {
            return new original(epoch).toString();
          },
          get(target, name, receiver) {
            return name === "now"
              ? () => epoch
              : Reflect.get(target, name, receiver);
          },
        });
      }, renderAtEpochMs);
      await page.goto(origin + candidate.basePath + "newsletter/" + slug, {
        waitUntil: "domcontentloaded",
      });
      await page
        .getByRole("button", { name: "Copy for Reddit", exact: true })
        .waitFor({ timeout: 90000 });
      await page
        .getByRole("heading", { name: /Local Acts/i })
        .first()
        .waitFor();
      await page
        .getByRole("heading", { name: /Recently added shows/i })
        .first()
        .waitFor();
      if (slug === "sfmusic")
        for (const name of ["San Francisco Events", "Nearby Events"])
          await page
            .getByRole("heading", { name, exact: false })
            .first()
            .waitFor();
      await page.getByRole("button", { name: /^raw$/i }).click();
      const raw = await page.locator("textarea").inputValue();
      await page.evaluate(() => {
        const clipboard = (
          navigator as unknown as {
            clipboard: { writeText(value: string): Promise<void> };
          }
        ).clipboard;
        const original = clipboard.writeText.bind(clipboard);
        clipboard.writeText = async (value) => {
          (
            globalThis as typeof globalThis & { copiedInput?: string }
          ).copiedInput = value;
          return original(value);
        };
      });
      await page
        .getByRole("button", { name: "Copy for Reddit", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Copied!", exact: true })
        .waitFor();
      const copied = await page.evaluate(
        () =>
          (globalThis as typeof globalThis & { copiedInput?: string })
            .copiedInput
      );
      const native = await page.evaluate(() =>
        (
          navigator as unknown as { clipboard: { readText(): Promise<string> } }
        ).clipboard.readText()
      );
      const heading = new Intl.DateTimeFormat("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(candidate.editionId + "T12:00:00Z"));
      if (
        !raw.split("\n")[0].includes("Week of " + heading) ||
        raw !== copied ||
        raw !== native.replace(/\r\n/g, "\n") ||
        !raw.includes("Steve's List at https://www.stevelist.com/") ||
        !raw
          .trimEnd()
          .endsWith("[This week’s shows on The List](" + footer + ")") ||
        (raw.match(/^### /gm) ?? []).length !== 2
      )
        throw Error("FRIDAY_DRAFT_RAW_COPY_MISMATCH");
      const bytes = Buffer.from(raw);
      bodies.set(slug, bytes);
      exports.push({ slug, sha256: sha256(bytes), bytes: bytes.length });
      await page.close();
    }
    verifyFiles();
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    for (const [slug, bytes] of bodies)
      writeDurableFile(join(directory, slug + ".md"), bytes);
    const receipt: DraftReceipt = {
      schemaVersion: 1,
      candidateId: candidate.candidateId,
      manifestSha256: candidate.manifestSha256,
      renderAtEpochMs,
      exports,
    };
    const receiptBytes = Buffer.from(canonicalJson(receipt) + "\n");
    writeDurableFile(receiptPath, receiptBytes);
    return { receiptSha256: sha256(receiptBytes), directory };
  } finally {
    if (browser) await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
