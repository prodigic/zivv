import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "./app.ts";
import { preparePreview, targetRegion } from "./edition.ts";

const credit =
  "-- event data sourced from Steve's List at https://www.stevelist.com/";
const local =
  "### 🏠 Local Acts Playing SF & Nearby This Week\n\n#### San Francisco Events\n\n**A local band**\n- Fri, Dec 25 · Example venue";
const recent =
  "### ✦ Recently added shows\n\n#### Nearby Events\n\n- Fri, Jan 1 · **Another band** at Example venue · **Postponed**";
const footer = (sf = true) =>
  `${credit}\n\n[This week’s shows on The List](https://list.sturgis.me/${sf ? "?region=sf" : ""})`;
const raw = (sf = true) =>
  `## Test Shows — Week of December 25, 2026\n\n---\n\n${local}\n\n---\n\n${recent}\n\n\n${footer(sf)}\n`;

test("select region by installation, not by a moderator checkbox on public subs", () => {
  assert.equal(targetRegion("SFMusic", true), "sf");
  assert.equal(targetRegion("BayArea", false), "bayarea");
  assert.equal(targetRegion("zivvtest"), "sf");
  assert.equal(targetRegion("zivvtest", true), "bayarea");
  assert.throws(() => targetRegion("elsewhere"), /no Zivv/);
});

test("real renderer boundaries are kept and complete sections can be toggled", () => {
  const full = preparePreview("sfmusic", raw().replace(/\n/g, "\r\n"));
  assert.equal(full.title, "Test Shows — Week of December 25, 2026");
  assert.equal(
    full.markdown,
    `${local}\n\n---\n\n${recent}\n\n\n${footer()}\n`
  );
  assert.equal(
    preparePreview("sfmusic", raw(), { recentlyAdded: false }).markdown,
    `${local}\n\n${footer()}\n`
  );
  const added = preparePreview("bayarea", raw(false), { localActs: false });
  assert.equal(added.markdown, `${recent}\n\n\n${footer(false)}\n`);
});

test("reject incorrect region, empty settings, broken attribution and full week", () => {
  assert.throws(() => preparePreview("bayarea", raw()), /regional link/);
  assert.throws(
    () =>
      preparePreview("sfmusic", raw(), {
        localActs: false,
        recentlyAdded: false,
      }),
    /at least one/
  );
  assert.throws(
    () => preparePreview("sfmusic", raw().replace(credit, "")),
    /credit/
  );
  assert.throws(
    () =>
      preparePreview(
        "sfmusic",
        raw().replace(credit, `---\n\n### All shows\n\n${credit}`)
      ),
    /unedited Raw/
  );
  assert.throws(
    () =>
      preparePreview(
        "sfmusic",
        raw().replace(recent, `${recent}\n\n### Other shows`)
      ),
    /unedited Raw/
  );
});

test("moderator flow reads install settings and returns a preview, never a post", async () => {
  const app = createApp(async () => ({
    subreddit: "bayarea",
    localActs: false,
  }));
  const menu = await app.request("/internal/menu/preview", { method: "POST" });
  assert.equal(menu.status, 200);
  assert.match(await menu.text(), /Bay Area/);
  const result = await app.request("/internal/form/preview", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ raw: raw(false), subreddit: "sfmusic" }),
  });
  assert.equal(result.status, 200);
  const body = await result.text();
  assert.match(body, /Postponed/);
  assert.match(body, /Nothing has been posted/);
  assert.doesNotMatch(body, /A local band/);
  assert.equal(
    (await app.request("/internal/publish", { method: "POST" })).status,
    404
  );
});
