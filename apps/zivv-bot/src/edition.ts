const source =
  "-- event data sourced from Steve's List at https://www.stevelist.com/";
const urls = {
  sf: "https://list.sturgis.me/?region=sf",
  bayarea: "https://list.sturgis.me/",
} as const;

type Settings = {
  localActs?: boolean;
  recentlyAdded?: boolean;
  testBayArea?: boolean;
};
export type Preview = {
  title: string;
  markdown: string;
  region: keyof typeof urls;
};

export function targetRegion(
  subreddit: string,
  testBayArea = false
): keyof typeof urls {
  switch (subreddit.toLowerCase()) {
    case "sfmusic":
      return "sf";
    case "bayarea":
      return "bayarea";
    case "zivvtest":
      return testBayArea ? "bayarea" : "sf";
    default:
      throw new Error("This community has no Zivv newsletter configuration.");
  }
}

export function preparePreview(
  subreddit: string,
  raw: string,
  settings: Settings = {}
): Preview {
  const region = targetRegion(subreddit, settings.testBayArea);
  if (settings.localActs === false && settings.recentlyAdded === false) {
    throw new Error(
      "Enable at least one newsletter section in the installation settings."
    );
  }
  if (raw.length > 50000)
    throw new Error("The supplied draft is too large to preview.");
  const trimmed = raw.replace(/\r\n/g, "\n").trim();
  const footer = `${source}\n\n[This week’s shows on The List](${urls[region]})`;
  if (!trimmed.endsWith(`\n\n${footer}`)) {
    throw new Error(
      "The draft is missing Steve’s List credit or the correct regional link."
    );
  }

  const headerAndSections = trimmed.slice(0, -(footer.length + 2));
  const [header, local, recent, ...extra] =
    headerAndSections.split(/\n\n---\n\n/);
  const titleMatch = /^## ([^\n]+)$/.exec(header ?? "");
  if (
    !titleMatch?.[1] ||
    !local ||
    !recent ||
    extra.length ||
    !/^### 🏠 Local Acts Playing [^\n]+ This Week\n\n/.test(local) ||
    !recent.startsWith("### ✦ Recently added shows\n\n") ||
    [local, recent].some((block) =>
      /^#{1,3} /m.test(block.split("\n").slice(1).join("\n"))
    )
  ) {
    throw new Error(
      "Use the unedited Raw Zivv newsletter with both expected sections."
    );
  }
  const enabled = [
    ...(settings.localActs === false ? [] : [local]),
    ...(settings.recentlyAdded === false ? [] : [recent]),
  ];
  return {
    title: titleMatch[1],
    markdown: `${enabled.join("\n\n---\n\n")}\n\n${footer}\n`,
    region,
  };
}
