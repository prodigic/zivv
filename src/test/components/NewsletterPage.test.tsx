/** @vitest-environment jsdom */

import "@testing-library/jest-dom/vitest";

import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { WeeklyEditionSummary } from "@/types/data.js";

const mock = vi.hoisted(() => {
  const loadChunk = vi
    .fn()
    .mockRejectedValue(new Error("events-2026-09.json unavailable"));
  const store = {
    artists: new Map(),
    events: new Map(),
    venues: new Map(),
    manifest: {
      datasetVersion: "newsletter-test",
      weeklyEdition: undefined as WeeklyEditionSummary | undefined,
      chunks: { events: [{ chunkId: "2026-09" }] },
    },
    loadedChunks: new Set<string>(),
    loading: {
      manifest: "success",
      artists: "success",
      venues: "success",
      indexes: "success",
      events: "success",
      search: "success",
    },
    errors: {
      manifest: null,
      artists: null,
      venues: null,
      indexes: null,
      events: null,
      search: null,
    },
    localArtistExclude: new Set<string>(),
    localArtistList: new Set<string>(),
    initialize: vi.fn().mockResolvedValue(undefined),
    loadChunk,
  };
  const useAppStore = (selector?: (value: typeof store) => unknown) =>
    selector ? selector(store) : store;
  return { loadChunk, store, useAppStore };
});

vi.mock("@/stores/appStore.js", () => ({
  useAppStore: mock.useAppStore,
}));

import NewsletterPage from "@/pages/NewsletterPage.js";

describe("NewsletterPage chunk loading", () => {
  beforeEach(() => {
    mock.loadChunk
      .mockReset()
      .mockRejectedValue(new Error("events-2026-09.json unavailable"));
    mock.store.loadedChunks = new Set();
    mock.store.errors.events = null;
    mock.store.manifest.weeklyEdition = undefined;
    mock.store.artists = new Map();
    mock.store.events = new Map();
    mock.store.venues = new Map();
    mock.store.localArtistList = new Set();
    mock.store.localArtistExclude = new Set();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("bolds a verified local support act without promoting a frequent touring headliner", () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-09-27T18:00:00Z"));
    mock.store.loadedChunks = new Set(["2026-09"]);
    const shows = [1, 2, 3].map((id) => ({
      id,
      date: "2026-09-28",
      dateEpochMs: Date.parse("2026-09-29T03:00:00Z"),
      venueId: id === 3 ? 2 : 1,
      venueName: "Test Venue",
      venueCity: "San Francisco",
      artistIds: [10, 20],
      headlinerArtistId: 10,
      tags: [],
      status: "confirmed",
      createdAtEpochMs: 0,
    }));
    mock.store.artists = new Map([
      [10, { id: 10, name: "Touring Visitor", upcomingEvents: shows }],
      [20, { id: 20, name: "Verified Local", upcomingEvents: [shows[0]] }],
    ]);
    mock.store.events = new Map(shows.map((show) => [show.id, show]));
    mock.store.venues = new Map([
      [1, { name: "Test Venue", city: "San Francisco" }],
      [2, { name: "Other Venue", city: "San Francisco" }],
    ]);
    mock.store.localArtistList = new Set(["verified local"]);
    const { container } = render(
      <MemoryRouter>
        <NewsletterPage />
      </MemoryRouter>
    );
    const boldNames = [...container.querySelectorAll("article strong")].map(
      (node) => node.textContent
    );
    expect(boldNames).toContain("Verified Local");
    expect(boldNames.some((name) => name?.includes("Touring Visitor"))).toBe(
      false
    );
    expect(container.querySelector("article")?.textContent).toContain(
      "Touring Visitor"
    );
  });

  it.each(["sfmusic", "bay-area"])(
    "keeps status corrections in the %s edition without advertising the old dates",
    async (slug) => {
      const now = Date.parse("2026-09-27T18:00:00Z");
      vi.spyOn(Date, "now").mockReturnValue(now);
      mock.store.loadedChunks = new Set(["2026-09"]);
      mock.store.manifest.weeklyEdition = {
        editionId: "2026-09-25",
        startEpochMs: Date.parse("2026-09-18T19:00:00Z"),
        endEpochMs: Date.parse("2026-09-25T19:00:00Z"),
        eventIds: [1, 2, 3, 4],
        datasetVersion: "newsletter-test",
      };
      const records = [
        { id: 1, act: 10, venue: "Old Room", status: "postponed", day: 28 },
        { id: 2, act: 10, venue: "New Room", status: "confirmed", day: 29 },
        {
          id: 3,
          act: 20,
          venue: "Cancelled Room",
          status: "cancelled",
          day: 30,
        },
        { id: 4, act: 30, venue: "Past Room", status: "cancelled", day: 25 },
        {
          id: 5,
          act: 40,
          venue: "Unlisted Room",
          status: "confirmed",
          day: 25,
        },
      ];
      const shows = records.map(({ id, act, venue, status, day }) => ({
        id,
        date: `2026-09-${day}`,
        dateEpochMs: Date.parse(`2026-09-${day}T23:00:00Z`),
        venueId: id,
        venueName: venue,
        venueCity: "San Francisco",
        headlinerArtistId: act,
        artistIds: [act],
        tags: status === "postponed" ? ["sold-out", "multiple-show"] : [],
        status,
        priceMin: 25,
        createdAtEpochMs: now - 3600000,
      }));
      mock.store.events = new Map(shows.map((show) => [show.id, show]));
      mock.store.venues = new Map(
        shows.map((show) => [
          show.venueId,
          { name: show.venueName, city: show.venueCity },
        ])
      );
      mock.store.artists = new Map(
        [
          { id: 10, name: "Returning Local" },
          { id: 20, name: "Cancelled Local" },
          { id: 30, name: "Past Local" },
          { id: 40, name: "Unlisted Local" },
        ].map((artist) => [
          artist.id,
          {
            ...artist,
            // Artist index rows have no status; the event map is authoritative.
            upcomingEvents: shows
              .filter((show) => show.headlinerArtistId === artist.id)
              .map(({ status: _status, ...row }) => row),
          },
        ])
      );
      mock.store.localArtistList = new Set(
        [...mock.store.artists.values()].map((artist) =>
          artist.name.toLowerCase()
        )
      );
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("navigator", { clipboard: { writeText } });
      render(
        <MemoryRouter initialEntries={[`/newsletter/${slug}`]}>
          <Routes>
            <Route path="/newsletter/:city?" element={<NewsletterPage />} />
          </Routes>
        </MemoryRouter>
      );

      try {
        expect(
          screen.getByText("Postponed", { selector: "strong" })
        ).toBeVisible();
        expect(
          screen.getAllByText(/^Cancelled$/, { selector: "strong" })
        ).toHaveLength(2);
        fireEvent.click(screen.getByRole("button", { name: "raw" }));
        const markdown = (screen.getByRole("textbox") as HTMLTextAreaElement)
          .value;
        const [local, recent] = markdown.split(/^### /m).slice(1);
        expect(markdown.split(/^### /m)).toHaveLength(3);
        expect(local).toContain("New Room");
        expect(local).not.toMatch(/Old Room|Cancelled Room|Past Room/);
        expect(recent).toMatch(/Old Room, San Francisco · \*\*Postponed\*\*$/m);
        expect(recent).toMatch(
          /Cancelled Room, San Francisco · \*\*Cancelled\*\*$/m
        );
        expect(recent).toMatch(
          /Past Room, San Francisco · \*\*Cancelled\*\*$/m
        );
        expect(recent).toMatch(/New Room, San Francisco · \$25/m);
        expect(recent).not.toMatch(/Unlisted Room|already happened/);
        fireEvent.click(
          screen.getByRole("button", { name: "Copy for Reddit" })
        );
        await waitFor(() => expect(writeText).toHaveBeenCalledWith(markdown));
      } finally {
        vi.unstubAllGlobals();
      }
    }
  );

  it("surfaces a failed required chunk without retrying or exposing copy", async () => {
    render(
      <MemoryRouter initialEntries={["/newsletter"]}>
        <NewsletterPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(
        screen.getByText("events-2026-09.json unavailable")
      ).toBeInTheDocument();
    });
    expect(mock.loadChunk).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("button", { name: "Copy for Reddit" })
    ).not.toBeInTheDocument();
  });

  it("splits every sfmusic section into SF then Nearby in preview and copied Markdown", async () => {
    const now = Date.parse("2026-09-27T18:00:00Z");
    vi.spyOn(Date, "now").mockReturnValue(now);
    mock.store.loadedChunks = new Set(["2026-09"]);
    const cities = [
      "San Francisco",
      "Oakland",
      "Berkeley",
      "Albany",
      "Emeryville",
      "Richmond",
      "S.F.",
      " oakland, CA ",
    ];
    const shows = cities.map((city, index) => ({
      id: index + 1,
      date: "2026-09-28",
      // Nearby starts earlier; SF still comes first in each section.
      dateEpochMs: Date.parse("2026-09-29T03:00:00Z") - index * 60000,
      venueId: index + 1,
      venueName: `Venue ${index + 1}`,
      venueCity: city,
      artistIds: [index + 1],
      headlinerArtistId: index + 1,
      tags: [],
      status: "confirmed",
      createdAtEpochMs: now - 3600000,
    }));
    mock.store.events = new Map(shows.map((show) => [show.id, show]));
    mock.store.venues = new Map(
      shows.map((show) => [
        show.venueId,
        { name: show.venueName, city: show.venueCity },
      ])
    );
    mock.store.artists = new Map(
      shows.map((show) => [
        show.id,
        { id: show.id, name: `Act ${show.id}`, upcomingEvents: [show] },
      ])
    );
    mock.store.localArtistList = new Set(shows.map((show) => `act ${show.id}`));
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const { container } = render(
      <MemoryRouter initialEntries={["/newsletter/sfmusic"]}>
        <Routes>
          <Route path="/newsletter/:city?" element={<NewsletterPage />} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByRole("link", { name: "sfmusic" })).toHaveAttribute(
      "href",
      "/newsletter/sfmusic"
    );
    expect(
      [...container.querySelectorAll("article h4")].map(
        (node) => node.textContent
      )
    ).toEqual([
      "San Francisco Events",
      "Nearby Events",
      "San Francisco Events",
      "Nearby Events",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "raw" }));
    const markdown = (screen.getByRole("textbox") as HTMLTextAreaElement).value;
    const sections = markdown.split(/^### /m).slice(1);
    expect(sections).toHaveLength(2);
    for (const section of sections) {
      const [, sf, nearby] = section.split(
        /#### (?:San Francisco Events|Nearby Events)\n/
      );
      for (const id of [1, 7]) {
        expect(sf).toContain(`Venue ${id}`);
        expect(nearby).not.toContain(`Venue ${id}`);
      }
      for (const id of [2, 3, 4, 8]) {
        expect(nearby).toContain(`Venue ${id}, ${cities[id - 1].trim()}`);
        expect(sf).not.toContain(`Venue ${id}`);
      }
      expect(section).not.toMatch(/Venue [56]/);
    }
    fireEvent.click(screen.getByRole("button", { name: "Copy for Reddit" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(markdown));

    fireEvent.click(screen.getByRole("link", { name: "SF" }));
    expect(container.querySelectorAll("article h4")).toHaveLength(0);
    const sfMarkdown = (screen.getByRole("textbox") as HTMLTextAreaElement)
      .value;
    expect(sfMarkdown).toContain("Venue 1");
    expect(sfMarkdown).not.toMatch(/Venue [234568]/);
  });

  it("keeps both sfmusic subsections when no shows qualify", () => {
    mock.store.loadedChunks = new Set(["2026-09"]);
    render(
      <MemoryRouter initialEntries={["/newsletter/sfmusic"]}>
        <Routes>
          <Route path="/newsletter/:city" element={<NewsletterPage />} />
        </Routes>
      </MemoryRouter>
    );
    expect(
      screen.getAllByRole("heading", { level: 4, name: "San Francisco Events" })
    ).toHaveLength(2);
    expect(
      screen.getAllByRole("heading", { level: 4, name: "Nearby Events" })
    ).toHaveLength(2);
    expect(screen.getAllByText("No additions this week.")).toHaveLength(2);
  });

  it.each([
    {
      slug: "bay-area",
      label: "Bay Area",
      cities: ["San Francisco", "Oakland", "Berkeley", "Petaluma", "", "549"],
    },
    {
      slug: "sfmusic",
      label: "sfmusic",
      cities: ["San Francisco", "Oakland", "Berkeley", "Albany"],
    },
    {
      slug: "east-bay",
      label: "East Bay",
      cities: ["Oakland", "Berkeley", "Emeryville", "Albany"],
    },
    {
      slug: "south-bay",
      label: "South Bay",
      cities: ["San Jose", "Santa Clara", "Mountain View"],
    },
  ])(
    "includes cities in every $label section, preview and copied Markdown",
    async ({ slug, label, cities }) => {
      const now = Date.parse("2026-09-27T18:00:00Z");
      vi.spyOn(Date, "now").mockReturnValue(now);
      mock.store.loadedChunks = new Set(["2026-09"]);
      const shows = cities.map((city, index) => ({
        id: index + 1,
        date: "2026-09-28",
        dateEpochMs: Date.parse("2026-09-29T03:00:00Z"),
        venueId: index + 1,
        venueName: `Venue ${index + 1}`,
        venueCity: city,
        artistIds: [index + 1],
        headlinerArtistId: index + 1,
        tags: [],
        status: "confirmed",
        createdAtEpochMs: now - 3600000,
        firstImportedBy: "steveslist",
      }));
      mock.store.events = new Map(shows.map((show) => [show.id, show]));
      mock.store.venues = new Map(
        shows.map((show) => [
          show.venueId,
          { name: show.venueName, city: show.venueCity },
        ])
      );
      mock.store.artists = new Map(
        shows.map((show) => [
          show.id,
          { id: show.id, name: `Act ${show.id}`, upcomingEvents: [show] },
        ])
      );
      mock.store.localArtistList = new Set(
        shows.map((show) => `act ${show.id}`)
      );
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText },
      });

      const { container } = render(
        <MemoryRouter initialEntries={[`/newsletter/${slug}`]}>
          <Routes>
            <Route path="/newsletter/:city?" element={<NewsletterPage />} />
          </Routes>
        </MemoryRouter>
      );

      expect(screen.getByRole("link", { name: label })).toHaveAttribute(
        "href",
        `/newsletter/${slug}`
      );
      expect(screen.getByRole("link", { name: label })).toHaveAttribute(
        "aria-current",
        "page"
      );
      const areaLabel = slug === "sfmusic" ? "SF & Nearby" : label;
      expect(
        screen.getByText(
          new RegExp(`${cities.length} ${areaLabel} shows this week`)
        )
      ).toBeInTheDocument();
      const weeklyShowsUrl =
        slug === "sfmusic"
          ? "https://list.sturgis.me/?region=sf"
          : slug === "bay-area"
            ? "https://list.sturgis.me/"
            : undefined;
      const allShowsHeading = screen.queryByRole("heading", {
        level: 3,
        name: new RegExp(`All ${areaLabel} Shows This Week`),
      });
      if (weeklyShowsUrl) {
        expect(allShowsHeading).not.toBeInTheDocument();
        expect(
          screen.getByRole("link", { name: "This week’s shows on The List" })
        ).toHaveAttribute("href", weeklyShowsUrl);
      } else {
        expect(allShowsHeading).toBeInTheDocument();
      }
      const articleText = container.querySelector("article")?.textContent ?? "";
      for (const [index, city] of cities.entries()) {
        const location = `Venue ${index + 1}, ${!city || city === "549" ? "City TBA" : city}`;
        expect(articleText.split(location)).toHaveLength(
          weeklyShowsUrl ? 3 : 4
        );
      }
      fireEvent.click(screen.getByRole("button", { name: "raw" }));
      const markdown = (screen.getByRole("textbox") as HTMLTextAreaElement)
        .value;
      const sections = markdown.split(/^### /m).slice(1);
      expect(sections).toHaveLength(weeklyShowsUrl ? 2 : 3);
      if (weeklyShowsUrl) {
        expect(markdown.trimEnd().split("\n").slice(-3)).toEqual([
          "-- event data sourced from Steve's List at https://www.stevelist.com/",
          "",
          `[This week’s shows on The List](${weeklyShowsUrl})`,
        ]);
      }
      for (const section of sections) {
        for (const [index, city] of cities.entries()) {
          expect(section).toContain(
            `Venue ${index + 1}, ${!city || city === "549" ? "City TBA" : city}`
          );
        }
      }
      fireEvent.click(screen.getByRole("button", { name: "Copy for Reddit" }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(markdown));
    }
  );
});
