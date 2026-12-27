import type { WebSourceEdition } from "../types/data.js";
/** Public wording shared by the site and exact newsletter Markdown. */
export function webSourceLabel(source: WebSourceEdition): string {
  return (
    "Web-source update: Steve’s List dated " +
    source.sourceDate +
    ", via Jon Luini’s officially linked mirror. Release edition " +
    source.releaseDate +
    ". This is separate from the Gmail edition."
  );
}
