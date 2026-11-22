// Offline evaluation wrapper: the existing presentation parser is the oracle.
// Coverage/closure checks are necessary because its literal fallback is not a validity signal.
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  parseExpression,
  appendSegments,
  expressionMarker,
  expressionTypes,
  segmentLimit,
} from "../app/features/chat/expression/parser.ts";

export function assessExpression(raw) {
  const headerValid = raw.startsWith(expressionMarker);
  let cursor = headerValid ? expressionMarker.length : 0;
  let completeCoverage = headerValid;
  let pairedBlocks = 0;
  let properClosures = headerValid;
  while (completeCoverage && cursor < raw.length) {
    cursor += /^\s*/u.exec(raw.slice(cursor))[0].length;
    if (cursor === raw.length) break;
    const type = expressionTypes.find((value) =>
      raw.startsWith("[" + value + "]", cursor),
    );
    if (!type) {
      completeCoverage = false;
      break;
    }
    const bodyStart = cursor + type.length + 2;
    const end = raw.indexOf("[/" + type + "]", bodyStart);
    if (end < 0) {
      properClosures = false;
      completeCoverage = false;
      break;
    }
    const finish = end + type.length + 3;
    const body = raw.slice(bodyStart, end);
    // A known opening label alone is insufficient: ask the actual parser whether
    // this complete block yields exactly that type/body, rather than literal fallback.
    const actual = parseExpression(
      expressionMarker + raw.slice(cursor, finish),
    );
    const expected = appendSegments([], [{ type, text: body }]);
    if (
      body.length > segmentLimit ||
      JSON.stringify(actual) !== JSON.stringify(expected)
    ) {
      completeCoverage = false;
      properClosures = false;
      break;
    }
    pairedBlocks++;
    cursor = finish;
  }
  const segments = parseExpression(raw);
  const visible = segments.map((s) => s.text).join("");
  const canonicalValid =
    headerValid &&
    completeCoverage &&
    properClosures &&
    pairedBlocks > 0 &&
    visible.trim().length > 0;
  const narrativeCharacters = segments
    .filter((s) => ["action", "narration"].includes(s.type))
    .reduce((sum, s) => sum + s.text.length, 0);
  return {
    headerValid,
    properClosures: headerValid && completeCoverage && properClosures,
    canonicalValid,
    pairedBlocks,
    parsedSegments: segments,
    thoughtSegmentsPresent: segments.some((s) => s.type === "thought"),
    labelledNarrativeFraction: canonicalValid
      ? narrativeCharacters / visible.length
      : null,
    // None of these metrics establishes semantic segmentation or narration quality.
    humanScores: {
      semanticSegmentation: null,
      naturalness: null,
      relevantActions: null,
      styleAppropriateDensity: null,
      roleplayVsLightNovel: null,
      avoidanceOfMechanicalGestures: null,
      monologueOffCompliance: null,
      evidence: null,
    },
  };
}

export async function scoreDirectory(directory) {
  const manifest = JSON.parse(
    await readFile(resolve(directory, "manifest.json"), "utf8"),
  );
  const rows = [];
  // Execution order is explicit in fixed-plan manifests. Historical six-case manifests retain their fixture order.
  const order =
    manifest.caseOrder?.map((id) => ({ id })) ?? manifest.fixture.order;
  for (const item of order) {
    let record;
    try {
      record = JSON.parse(
        await readFile(resolve(directory, item.id + ".json"), "utf8"),
      );
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      rows.push({ id: item.id, status: "no-completed-response" });
      continue;
    }
    rows.push({
      id: item.id,
      mode: record.mode,
      ...assessExpression(record.raw),
    });
  }
  await writeFile(
    resolve(directory, "syntax-scores.json"),
    JSON.stringify(rows, null, 2) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  return rows;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  if (process.argv.length !== 3)
    throw new Error("Pass one local evaluation directory; no network is used.");
  const rows = await scoreDirectory(resolve(process.argv[2]));
  console.log(
    JSON.stringify(
      rows.map(({ id, canonicalValid, status }) => ({
        id,
        canonicalValid,
        status,
      })),
    ),
  );
}
