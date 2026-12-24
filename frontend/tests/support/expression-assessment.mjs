// Test oracle for structured expression syntax: the existing presentation parser decides.
// Coverage/closure checks are necessary because its literal fallback is not a validity signal.
import {
  parseExpression,
  appendSegments,
  expressionMarker,
  expressionTypes,
  segmentLimit,
} from "../../app/features/chat/expression/parser.ts";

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
  return {
    headerValid,
    properClosures: headerValid && completeCoverage && properClosures,
    canonicalValid,
    pairedBlocks,
    parsedSegments: segments,
  };
}
