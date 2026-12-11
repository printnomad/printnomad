// Where the build finds the profile catalog: PN_PROFILES_DIR, or the local copy that
// `npm run catalog` makes (.catalog/, ignored by git). Without one it stops: the extension
// would build fine but offer no printers.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function profilesDir() {
  const here = dirname(fileURLToPath(import.meta.url));
  const dir = process.env.PN_PROFILES_DIR || join(here, ".catalog", "site");
  if (!existsSync(join(dir, "catalog.json"))) {
    console.error(`no profile catalog in ${dir}: run \`npm run catalog\` (once; it downloads the slicers' profiles)`);
    process.exit(1);
  }
  return dir;
}
