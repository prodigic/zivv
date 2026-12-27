/** Every effective ETL configuration input, including explicit absent files. */
export const CANDIDATE_CONFIG_FILES = [
  "venue-sources.json",
  "venue-location-corrections.json",
  "venue-details.json",
  "venue-maps.json",
  "event-posters.json",
  "artist-reviews.json",
  "artist-links.json",
  "event-slug-redirects.json",
  "local-artist-verification.json",
  "ingestion/weekly-editions.json",
  "ingestion/web-edition.json",
  "events.txt",
  "venues.txt",
] as const;
