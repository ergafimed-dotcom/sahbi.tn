/** Shared page assets (the real brand logo, embedded). */

import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** The real Sahbi logo as a data URI, or undefined when absent. */
export async function realLogoDataUri(baseDir = process.cwd()): Promise<string | undefined> {
  try {
    const bytes = await readFile(join(baseDir, "public", "logo.png"));
    return `data:image/png;base64,${bytes.toString("base64")}`;
  } catch {
    return undefined;
  }
}
