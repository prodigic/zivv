import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { preparePreview } from "./edition.ts";

const receipt: {
  exports: Array<{ slug: string; bytes: number; sha256: string }>;
} = JSON.parse(
  readFileSync(
    new URL("./fixtures/renderer-receipt.json", import.meta.url),
    "utf8"
  )
);
const credit =
  "-- event data sourced from Steve's List at https://www.stevelist.com/";
for (const [community, slug, link] of [
  ["sfmusic", "sfmusic", "https://list.sturgis.me/?region=sf"],
  ["bayarea", "bay-area", "https://list.sturgis.me/"],
] as const) {
  const bytes = readFileSync(
    new URL("./fixtures/" + slug + ".raw.txt", import.meta.url)
  );
  const raw = bytes.toString("utf8");
  test(community + " consumes the exact verified renderer handoff", () => {
    const record = receipt.exports.find((entry) => entry.slug === slug);
    assert(record, "Renderer receipt must identify each export");
    assert.equal(bytes.length, record.bytes);
    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      record.sha256
    );
    const preview = preparePreview(community, raw);
    const title = raw.split("\n")[0];
    assert(title, "Renderer fixture must contain its title");
    assert.equal(preview.title, title.slice(3));
    assert.equal(preview.markdown, raw.slice(raw.indexOf("### 🏠")));
    assert(preview.markdown.includes("Fixture Band"));
    assert(
      preview.markdown
        .trimEnd()
        .endsWith("[This week’s shows on The List](" + link + ")")
    );
  });
  test(community + " selects complete sections independently", () => {
    const local = preparePreview(community, raw, { recentlyAdded: false });
    assert(local.markdown.includes("### 🏠 Local Acts"));
    assert(!local.markdown.includes("### ✦ Recently added"));
    assert(!local.markdown.includes("Fixture Band"));
    const recent = preparePreview(community, raw, { localActs: false });
    assert(!recent.markdown.includes("### 🏠 Local Acts"));
    assert(recent.markdown.includes("### ✦ Recently added"));
    assert(recent.markdown.includes("Fixture Band"));
    for (const output of [local, recent]) {
      assert.equal(output.markdown.split(credit).length - 1, 1);
      assert(
        output.markdown
          .trimEnd()
          .endsWith("[This week’s shows on The List](" + link + ")")
      );
      assert(!output.markdown.includes("### All shows"));
    }
    assert.throws(
      () =>
        preparePreview(community, raw, {
          localActs: false,
          recentlyAdded: false,
        }),
      /at least one/
    );
  });
  test(community + " keeps public installation region authoritative", () => {
    assert.equal(
      preparePreview(community, raw, { testBayArea: community === "sfmusic" })
        .region,
      community === "sfmusic" ? "sf" : "bayarea"
    );
    assert.equal(
      preparePreview("zivvtest", raw, { testBayArea: community === "bayarea" })
        .markdown,
      preparePreview(community, raw).markdown
    );
    assert.throws(
      () =>
        preparePreview(community === "sfmusic" ? "bayarea" : "sfmusic", raw),
      /regional link/
    );
  });
}
