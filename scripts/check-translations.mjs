import { readFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Include object nodes as well as leaves, so empty objects and structural
// mismatches cannot disappear during flattening. Arrays use numeric paths.
function collectPaths(value, prefix = "", paths = new Map()) {
  const kind = Array.isArray(value) ? "array" : typeof value;
  paths.set(prefix || "<root>", value === null ? "null" : kind);
  if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      collectPaths(child, prefix ? `${prefix}.${key}` : key, paths);
    }
  }
  return paths;
}

export function compareTranslations(reference, translated) {
  const expected = collectPaths(reference);
  const actual = collectPaths(translated);
  const errors = [];
  for (const [path, kind] of expected) {
    if (!actual.has(path)) errors.push(`Missing in zh-CN: ${path}`);
    else if (actual.get(path) !== kind)
      errors.push(
        `Type mismatch at ${path}: en=${kind}, zh-CN=${actual.get(path)}`,
      );
  }
  for (const path of actual.keys()) {
    if (!expected.has(path)) errors.push(`Extra in zh-CN: ${path}`);
  }
  return errors.sort();
}

async function main() {
  const resources = await Promise.all(
    ["en", "zh-CN"].map(async (locale) =>
      JSON.parse(
        await readFile(
          new URL(`../app/i18n/locales/${locale}.json`, import.meta.url),
          "utf8",
        ),
      ),
    ),
  );
  const errors = compareTranslations(...resources);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else console.log("Translation keys and structures match: en / zh-CN.");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  main().catch((error) => {
    console.error(`Translation validation failed: ${error.message}`);
    process.exitCode = 1;
  });
}
