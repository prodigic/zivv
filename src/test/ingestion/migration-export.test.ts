import { afterEach, describe, expect, it, vi } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { migrateExistingCatalog } from "../../lib/ingestion/migrate.js";
import { ETLProcessor } from "../../lib/etl/processor.js";
import {
  importSteveContent,
  importVenueBatch,
} from "../../lib/ingestion/imports.js";
import { loadLedger, saveLedgerAtomic } from "../../lib/ingestion/ledger.js";
import { ledgerDigest } from "../../lib/ingestion/sqlite-store.js";
import {
  decryptLedgerSnapshot,
  encryptLedgerSnapshot,
} from "../../lib/ingestion/encrypted-backup.js";
import type { Artist, Event, Venue } from "../../types/events.js";

const directories: string[] = [];
const created = Date.parse("2026-08-21T19:00:00Z");
function setup() {
  const root = mkdtempSync(join(tmpdir(), "zivv-ingestion-"));
  directories.push(root);
  const event = {
    id: 101,
    slug: "2026-12-01-test-band-test-hall",
    date: "2026-12-01",
    dateEpochMs: Date.parse("2026-12-01T12:00:00Z"),
    startTimeEpochMs: Date.parse("2026-12-01T20:00:00Z"),
    timezone: "America/Los_Angeles",
    headlinerArtistId: 201,
    artistIds: [201],
    venueId: 301,
    isFree: false,
    priceMin: 20,
    ageRestriction: "21+",
    status: "confirmed",
    tags: [],
    venueType: "club",
    createdAtEpochMs: created,
    updatedAtEpochMs: created,
    sourceLineNumber: 1,
  } as Event;
  const artist = {
    id: 201,
    name: "Test Band",
    normalizedName: "test",
    slug: "test-band",
    aliases: [],
    upcomingEventCount: 1,
    totalEventCount: 1,
    upcomingEvents: [],
    createdAtEpochMs: created,
    updatedAtEpochMs: created,
  } as Artist;
  const venue = {
    id: 301,
    name: "Test Hall",
    normalizedName: "test hall",
    slug: "test-hall",
    city: "S.f",
    address: "1 Mission Street",
    ageRestriction: "21+",
    upcomingEventCount: 1,
    totalEventCount: 1,
    upcomingEvents: [],
    createdAtEpochMs: created,
    updatedAtEpochMs: created,
    sourceLineNumber: 1,
  } as Venue;
  mkdirSync(join(root, "public/data"), { recursive: true });
  mkdirSync(join(root, "data"));
  const write = (file: string, value: unknown) =>
    writeFileSync(join(root, file), JSON.stringify(value));
  write("public/data/events-2026-12.json", {
    chunkId: "2026-12",
    events: [event],
  });
  write("public/data/artists.json", [artist]);
  write("public/data/venues.json", [venue]);
  write("public/data/manifest.json", {
    datasetVersion: "old",
    schemaVersion: "1.0.0",
    totalEvents: 1,
    totalArtists: 1,
    totalVenues: 1,
  });
  write("data/venue-sources.json", {
    sources: [{ sourceId: "test-hall", venueId: 301, enabled: false }],
  });
  writeFileSync(
    join(root, "data/events.txt"),
    "dec 1 2026 Test Band at Test Hall, S.F. 21+ $20 8pm\n"
  );
  writeFileSync(
    join(root, "data/venues.txt"),
    "Test Hall, 1 Mission Street, S.F. 21+\n"
  );
  return { root, event, artist, venue };
}
afterEach(() => {
  for (const dir of directories.splice(0)) {
    if (!resolve(dir).startsWith(resolve(tmpdir(), "zivv-ingestion-")))
      throw new Error("Unsafe test cleanup path");
    rmSync(dir, { recursive: true, force: true });
  }
});

// Keep the December 1 fixture upcoming regardless of the date CI runs.
async function exportBeforeFixtureShow(root: string) {
  const clock = vi
    .spyOn(Date, "now")
    .mockReturnValue(Date.parse("2026-11-30T20:00:00Z"));
  try {
    return await new ETLProcessor(root).processData();
  } finally {
    clock.mockRestore();
  }
}

describe("migration and ledger export", () => {
  it("binds exports to the captured ledger and distinguishes a stale recovery snapshot", async () => {
    const { root } = setup();
    await migrateExistingCatalog(root);
    const ledgerPath = join(root, "data/ingestion/ledger.json");
    const before = await loadLedger(ledgerPath);
    const recoveryKey = Buffer.alloc(32, 7);
    const oldSnapshot = encryptLedgerSnapshot(before, recoveryKey);
    const first = await new ETLProcessor(root).processData();
    expect(first.success).toBe(true);
    expect(first.manifest.sourceLedgerRevision).toBe(
      ledgerDigest(decryptLedgerSnapshot(oldSnapshot, recoveryKey))
    );

    const changed = structuredClone(before);
    changed.events[0].priceMin = 25;
    changed.version = "synthetic-correction";
    await saveLedgerAtomic(ledgerPath, changed);
    const next = await new ETLProcessor(root).processData();
    expect(next.success).toBe(true);
    expect(next.manifest.sourceLedgerRevision).toBe(ledgerDigest(changed));
    expect(next.manifest.sourceLedgerRevision).not.toBe(
      ledgerDigest(decryptLedgerSnapshot(oldSnapshot, recoveryKey))
    );
    const written = JSON.parse(
      readFileSync(join(root, "public/data/manifest.json"), "utf8")
    );
    expect(written.sourceLedgerRevision).toBe(
      next.manifest.sourceLedgerRevision
    );
    expect(await loadLedger(ledgerPath)).toEqual(changed);
  });

  it("exports artist links without a review and leaves canonical history untouched", async () => {
    const { root } = setup();
    await migrateExistingCatalog(root);
    const ledgerPath = join(root, "data/ingestion/ledger.json");
    const before = readFileSync(ledgerPath, "utf8");
    const link = {
      kind: "bandcamp",
      url: "https://testband.bandcamp.com/album/demo",
      embed: { albumId: "12345", title: "Demo" },
    };
    writeFileSync(
      join(root, "data/artist-links.json"),
      JSON.stringify({
        schemaVersion: 1,
        artists: [
          {
            artistId: 201,
            artistName: "Test Band",
            links: [
              {
                ...link,
                sourceUrl: link.url,
                checkedOn: "2026-10-10",
                evidence: "Synthetic artist profile identity.",
              },
            ],
          },
        ],
      })
    );
    const result = await new ETLProcessor(root).processData();
    expect(result.success).toBe(true);
    const [artist] = JSON.parse(
      readFileSync(join(root, "public/data/artists.json"), "utf8")
    );
    expect(artist).toMatchObject({
      id: 201,
      name: "Test Band",
      createdAtEpochMs: created,
      links: [link],
    });
    expect(artist.vibe).toBeUndefined();
    expect(result.manifest?.sourceFiles.artistLinks).toBeDefined();
    expect(result.manifest.sourceLedgerRevision).toBe(
      ledgerDigest(await loadLedger(ledgerPath))
    );
    expect(readFileSync(ledgerPath, "utf8")).toBe(before);
  });

  it("exports attributed artist reviews without changing ledger identities or history", async () => {
    const { root } = setup();
    await migrateExistingCatalog(root);
    const ledgerPath = join(root, "data/ingestion/ledger.json");
    const before = readFileSync(ledgerPath, "utf8");
    const vibe = {
      summary: "Loud guitars and patient arrangements.",
      basis: "release",
      checkedOn: "2026-10-10",
      reviews: [
        {
          url: "https://example.org/review",
          title: "Album review",
          publication: "Music Journal",
          author: null,
          publishedOn: null,
          kind: "release",
          reviewedWork: "Album",
        },
      ],
    };
    writeFileSync(
      join(root, "data/artist-reviews.json"),
      JSON.stringify({
        schemaVersion: 1,
        artists: [
          {
            ...vibe,
            artistId: 201,
            artistName: "Test Band",
            identityEvidence:
              "Synthetic original review links to the official artist.",
          },
        ],
      })
    );
    const result = await new ETLProcessor(root).processData();
    expect(result.success).toBe(true);
    const artists = JSON.parse(
      readFileSync(join(root, "public/data/artists.json"), "utf8")
    );
    expect(artists[0]).toMatchObject({
      id: 201,
      name: "Test Band",
      createdAtEpochMs: created,
      vibe,
    });
    expect(result.manifest?.sourceFiles.artistReviews).toBeDefined();
    expect(readFileSync(ledgerPath, "utf8")).toBe(before);
  });

  it("exports reviewed show artwork into events and summaries without changing the ledger", async () => {
    const { root, event } = setup();
    await migrateExistingCatalog(root);
    const ledgerPath = join(root, "data/ingestion/ledger.json");
    const before = readFileSync(ledgerPath, "utf8");
    const poster = {
      imageUrl: "https://example.org/flyer.jpg",
      eventUrl: "https://example.org/show",
      kind: "poster",
      checkedOn: "2026-10-10",
    };
    writeFileSync(
      join(root, "data/event-posters.json"),
      JSON.stringify({
        schemaVersion: 1,
        events: [
          {
            ...poster,
            eventId: 101,
            eventSlug: event.slug,
            date: event.date,
            venueId: 301,
            venueName: "Test Hall",
            headlinerArtistId: 201,
            headlinerName: "Test Band",
            evidence: "Synthetic official listing.",
          },
        ],
      })
    );
    const result = await exportBeforeFixtureShow(root);
    expect(result.success).toBe(true);
    const read = (file: string) =>
      JSON.parse(readFileSync(join(root, "public/data", file), "utf8"));
    expect(read("events-2026-12.json").events[0]).toMatchObject({
      id: 101,
      createdAtEpochMs: created,
      poster,
    });
    expect(read("venues.json")[0].upcomingEvents[0].poster).toEqual(poster);
    expect(read("artists.json")[0].upcomingEvents[0].poster).toEqual(poster);
    expect(result.manifest?.sourceFiles.eventPosters).toBeDefined();
    expect(readFileSync(ledgerPath, "utf8")).toBe(before);
  });

  it("exports reviewed map coordinates without changing IDs, first-added history, or events", async () => {
    const { root } = setup();
    await migrateExistingCatalog(root);
    const ledgerPath = join(root, "data/ingestion/ledger.json");
    const ledgerBefore = readFileSync(ledgerPath, "utf8");
    const readExport = (file: string) =>
      JSON.parse(readFileSync(join(root, "public/data", file), "utf8"));

    // A catalog without the optional registry must still export normally.
    expect((await new ETLProcessor(root).processData()).success).toBe(true);
    const venuesBefore: Venue[] = readExport("venues.json");
    const artistsBefore: Artist[] = readExport("artists.json");
    const eventsBefore = readExport("events-2026-12.json").events;
    expect(venuesBefore[0].mapLocation).toBeUndefined();
    const location = {
      latitude: 37.7749,
      longitude: -122.4194,
      precision: "address",
      sourceUrl: "https://example.org/test-hall/location",
      matchedAddress: "1 Mission Street, San Francisco, CA",
    };
    writeFileSync(
      join(root, "data/venue-maps.json"),
      JSON.stringify({
        schemaVersion: 1,
        venues: [
          {
            venueId: 301,
            venueName: "Test Hall",
            queryAddress: "1 Mission Street, San Francisco, CA",
            location,
            notes: "Synthetic reviewed address coordinate.",
            checkedOn: "2026-10-02",
          },
        ],
      })
    );
    const result = await new ETLProcessor(root).processData();
    expect(result.success).toBe(true);
    expect(readExport("venues.json")).toEqual([
      { ...venuesBefore[0], mapLocation: location },
    ]);
    expect(readExport("artists.json")).toEqual(artistsBefore);
    expect(readExport("events-2026-12.json").events).toEqual(eventsBefore);
    expect(result.manifest).toMatchObject({
      totalEvents: 1,
      totalArtists: 1,
      totalVenues: 1,
    });
    expect(readFileSync(ledgerPath, "utf8")).toBe(ledgerBefore);
  });

  it("exports reviewed venue details and city indexes without changing event identity", async () => {
    const { root } = setup();
    await migrateExistingCatalog(root);
    const before = await loadLedger(join(root, "data/ingestion/ledger.json"));
    writeFileSync(
      join(root, "data/venue-details.json"),
      JSON.stringify({
        schemaVersion: 1,
        venues: [
          {
            venueId: 301,
            venueName: "Test Hall",
            streetAddress: "123 Verified Street",
            city: "San Francisco",
            website: "https://example.org/test-hall/",
            status: "verified",
            sources: ["https://example.org/test-hall/contact"],
            notes: "Synthetic official contact evidence.",
            checkedOn: "2026-10-02",
          },
        ],
      })
    );
    expect((await exportBeforeFixtureShow(root)).success).toBe(true);
    const venues = JSON.parse(
      readFileSync(join(root, "public/data/venues.json"), "utf8")
    );
    expect(venues[0]).toMatchObject({
      id: 301,
      address: "123 Verified Street",
      city: "San Francisco",
      website: "https://example.org/test-hall/",
      createdAtEpochMs: before.venues[0].createdAtEpochMs,
    });
    const artists = JSON.parse(
      readFileSync(join(root, "public/data/artists.json"), "utf8")
    );
    expect(artists[0].upcomingEvents[0].venueCity).toBe("San Francisco");
    const indexes = JSON.parse(
      readFileSync(join(root, "public/data/indexes.json"), "utf8")
    );
    expect(indexes.eventsByCity["San Francisco"]).toContain(101);
    expect(
      (await loadLedger(join(root, "data/ingestion/ledger.json"))).events
    ).toEqual(before.events);
  });

  it("exports retired links to the surviving event's current month", async () => {
    const { root, event } = setup();
    await migrateExistingCatalog(root);
    const oldSlug = "2026-10-02-test-band-old-hall";
    writeFileSync(
      join(root, "data/event-slug-redirects.json"),
      JSON.stringify([
        {
          slug: oldSlug,
          eventId: event.id,
          source: "https://example.org/rescheduled",
        },
      ])
    );
    const result = await new ETLProcessor(root).processData();
    expect(result.success).toBe(true);
    const indexes = JSON.parse(
      readFileSync(join(root, "public/data/indexes.json"), "utf8")
    );
    expect(indexes.eventSlugRedirects).toEqual({
      [oldSlug]: { eventId: event.id, chunkId: "2026-12" },
    });
    writeFileSync(
      join(root, "data/event-slug-redirects.json"),
      JSON.stringify([
        {
          slug: oldSlug,
          eventId: 999,
          source: "https://example.org/rescheduled",
        },
      ])
    );
    expect((await new ETLProcessor(root).processData()).success).toBe(false);
  });
  it("applies reviewed city corrections to venues, artist summaries, and indexes while preserving events", async () => {
    const { root, event } = setup();
    await migrateExistingCatalog(root);
    const before = await loadLedger(join(root, "data/ingestion/ledger.json"));
    writeFileSync(
      join(root, "data/venue-location-corrections.json"),
      JSON.stringify([
        {
          venueId: 301,
          venueName: "Test Hall",
          city: "Oakland",
          sources: ["https://example.org/location"],
        },
      ])
    );
    const result = await exportBeforeFixtureShow(root);
    expect(result.success).toBe(true);
    const venues = JSON.parse(
      readFileSync(join(root, "public/data/venues.json"), "utf8")
    );
    const artists = JSON.parse(
      readFileSync(join(root, "public/data/artists.json"), "utf8")
    );
    expect(venues[0]).toMatchObject({ id: 301, city: "Oakland" });
    expect(artists[0].upcomingEvents[0]).toMatchObject({
      id: event.id,
      venueCity: "Oakland",
      createdAtEpochMs: created,
    });
    const exported = JSON.parse(
      readFileSync(join(root, "public/data/events-2026-12.json"), "utf8")
    ).events;
    expect(exported).toEqual(before.events);
    const indexes = JSON.parse(
      readFileSync(join(root, "public/data/indexes.json"), "utf8")
    );
    expect(JSON.stringify(indexes)).toContain("Oakland");
    expect(
      (await loadLedger(join(root, "data/ingestion/ledger.json"))).events
    ).toEqual(before.events);
  });

  it("rejects a reviewed location entry targeting a different venue name", async () => {
    const { root } = setup();
    await migrateExistingCatalog(root);
    writeFileSync(
      join(root, "data/venue-location-corrections.json"),
      JSON.stringify([
        {
          venueId: 301,
          venueName: "Different Hall",
          city: "Oakland",
          sources: ["https://example.org/location"],
        },
      ])
    );
    const result = await new ETLProcessor(root).processData();
    expect(result.success).toBe(false);
    expect(result.errors[0].message).toMatch(/name mismatch/);
    expect(
      JSON.parse(readFileSync(join(root, "public/data/venues.json"), "utf8"))[0]
        .city
    ).toBe("S.f");
  });
  it("rebuilds local lists from evidence instead of copying stale compatibility labels", async () => {
    const { root } = setup();
    await migrateExistingCatalog(root);
    writeFileSync(
      join(root, "data/local-artists.json"),
      JSON.stringify(["Touring Visitor"])
    );
    writeFileSync(
      join(root, "data/local-artist-verification.json"),
      JSON.stringify({
        schemaVersion: 1,
        entries: [
          {
            name: "Touring Visitor",
            normalizedName: "touring visitor",
            status: "local",
            method: "legacy-local-artist-list",
            verifiedAtEpochMs: 1,
          },
          {
            name: "Test Band",
            normalizedName: "test band",
            status: "local",
            method: "web-origin-check",
            verifiedAtEpochMs: 2,
            evidence: "Official bio: Oakland.",
            sources: ["https://example.org/bio"],
          },
        ],
      })
    );
    expect((await new ETLProcessor(root).processData()).success).toBe(true);
    expect(
      JSON.parse(
        readFileSync(join(root, "public/data/local-artists.json"), "utf8")
      )
    ).toEqual(["Test Band"]);
  });
  it("backfills the exact prior catalog and does not repeat the migration", async () => {
    const { root, event } = setup();
    await migrateExistingCatalog(root, Date.parse("2026-09-07T12:00:00Z"));
    const path = join(root, "data/ingestion/ledger.json");
    const before = readFileSync(path, "utf8");
    const ledger = await loadLedger(path);
    expect(ledger.events).toHaveLength(1);
    expect(ledger.events[0]).toMatchObject({
      id: event.id,
      createdAtEpochMs: created,
      firstImportedBy: "steveslist",
      addedDateProvenance: "legacy-batch",
      timeBasis: "legacy-wall-clock",
    });
    expect(ledger.events[0].sources.some((s) => s.kind === "steveslist")).toBe(
      true
    );
    expect((await migrateExistingCatalog(root)).migrated).toBe(false);
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  it("exports valid checksums and preserves history after a cold rebuild", async () => {
    const { root } = setup();
    await migrateExistingCatalog(root);
    const first = await new ETLProcessor(root).processData();
    expect(first.success).toBe(true);
    for (const file of [
      ...first.manifest.chunks.events,
      first.manifest.chunks.artists,
      first.manifest.chunks.venues,
      first.manifest.chunks.indexes,
      first.manifest.chunks.recentAdditions!,
    ]) {
      const bytes = readFileSync(join(root, "public/data", file.filename));
      expect(file.size).toBe(bytes.length);
      expect(file.checksum).toBe(
        `sha256-${createHash("sha256").update(bytes).digest("hex")}`
      );
    }
    rmSync(join(root, "public/data"), { recursive: true });
    const rebuilt = await new ETLProcessor(root).processData();
    expect(rebuilt.success).toBe(true);
    const events = JSON.parse(
      readFileSync(join(root, "public/data/events-2026-12.json"), "utf8")
    ).events;
    expect(events[0]).toMatchObject({
      id: 101,
      createdAtEpochMs: created,
      firstImportedBy: "steveslist",
    });
  });

  it("fails without ledger and leaves existing output unchanged", async () => {
    const { root } = setup();
    const path = join(root, "public/data/manifest.json");
    const before = readFileSync(path, "utf8");
    expect((await new ETLProcessor(root).processData()).success).toBe(false);
    expect(readFileSync(path, "utf8")).toBe(before);
    await migrateExistingCatalog(root);
    writeFileSync(join(root, "data/ingestion/ledger.json"), "broken");
    expect((await new ETLProcessor(root).processData()).success).toBe(false);
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  it("routes daily and weekly observations through one identity without resetting newness", async () => {
    const { root, event, artist, venue } = setup();
    await migrateExistingCatalog(root);
    const observed = Date.parse("2026-09-08T19:00:00Z");
    const newShow = {
      ...event,
      id: 102 as Event["id"],
      date: "2026-12-02",
      dateEpochMs: Date.parse("2026-12-02T12:00:00Z"),
      startTimeEpochMs: Date.parse("2026-12-03T04:00:00Z"),
      timeBasis: "instant" as const,
      slug: "new-show",
    };
    const batch = {
      runId: "daily-1",
      origin: "zivv-venue-import" as const,
      sourceId: "test-hall",
      observedAtEpochMs: observed,
      events: [{ event: newShow, externalEventId: "provider-123" }],
      artists: [artist],
      venues: [venue],
    };
    const daily = await importVenueBatch(root, batch);
    expect(daily.report.newEventIds).toHaveLength(1);
    expect(daily.ledger.runs[0].status).toBe("committed");
    expect(daily.ledger.runs[0].committedAtEpochMs).toEqual(expect.any(Number));
    const weekly = await importSteveContent(
      root,
      "dec 2 2026 Test Band at Test Hall, S.F. 21+ $20 8pm\n",
      { observedAtEpochMs: observed + 3 * 86400000 }
    );
    expect(weekly.report.newEventIds).toHaveLength(0);
    expect(weekly.report.review).toHaveLength(0);
    const matched = weekly.ledger.events.find(
      (e) => e.id === daily.report.newEventIds[0]
    )!;
    expect(matched.firstImportedBy).toBe("zivv-venue-import");
    expect(matched.createdAtEpochMs).toBe(observed);
    expect(new Set(matched.sources.map((s) => s.kind))).toEqual(
      new Set(["venue-calendar", "steveslist"])
    );
    const path = join(root, "data/ingestion/ledger.json");
    const saved = readFileSync(path, "utf8");
    expect((await importVenueBatch(root, batch)).report.replay).toBe(true);
    expect(readFileSync(path, "utf8")).toBe(saved);
  });

  it("rejects corrupted replay evidence without changing canonical history", async () => {
    const { root } = setup();
    await migrateExistingCatalog(root);
    const content = "dec 2 2026 Test Band at Test Hall, S.F. 21+ $20 8pm\n";
    const result = await importSteveContent(root, content);
    const ledgerPath = join(root, "data/ingestion/ledger.json");
    const saved = readFileSync(ledgerPath, "utf8");
    const name = createHash("sha256").update(result.report.runId).digest("hex");
    writeFileSync(
      join(root, "data/ingestion/reports", `${name}.json`),
      JSON.stringify({ ...result.report, newEventIds: [999999] })
    );
    await expect(importSteveContent(root, content)).rejects.toThrow(
      "disagrees with durable run"
    );
    expect(readFileSync(ledgerPath, "utf8")).toBe(saved);
  });
});
