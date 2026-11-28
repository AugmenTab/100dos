// A human-readable ammunition compatibility designation ("7.62x39mm",
// "12 Gauge", "Plasma"). Not an identifier, a Weapon Category, or a setting
// namespace: Ammunition from different settings is compatible exactly when
// their normalized Calibers match. The authored value is kept for display.
export type Caliber = string;

// Matches a dimensional designation: numbers joined by a multiplication
// sign, optionally with spaces and a millimetre suffix ("7.62 × 39 mm").
const DIMENSIONAL = /(?<![\w.])(\d+(?:\.\d+)?(?:\s*[x×✕*]\s*\d+(?:\.\d+)?)*)\s*(mm)?(?![\w.])/giu;

// The form two Calibers are compared in. The convention:
//   1. Case is ignored, surrounding whitespace dropped, and internal runs
//      of whitespace collapsed to one space.
//   2. Every multiplication sign between numbers (×, ✕, X, x, *) becomes a
//      lowercase "x", with no surrounding spaces: "7.62 X 39" → "7.62x39".
//   3. A multi-dimensional designation (one with an "x") is in
//      millimetres by convention, so the "mm" suffix is optional and always
//      normalized on: "7.62x39" and "7.62x39 mm" both → "7.62x39mm".
//   4. A single number keeps its suffix as authored, attached: "9 mm" →
//      "9mm", but "9" stays "9" and "12 Gauge" stays "12 gauge" — a bare
//      number is not assumed to be millimetres.
// No aliases are inferred: "9mm" and "9x19mm" remain different Calibers.
export function normalizeCaliber(caliber: Caliber): string {
  const collapsed = caliber.trim().replace(/\s+/gu, " ").toLowerCase();
  return collapsed.replace(DIMENSIONAL, (_match, dimensions: string, mm: string | undefined) => {
    const joined = dimensions.replace(/\s*[x×✕*]\s*/gu, "x");
    return joined.includes("x") || mm ? `${joined}mm` : joined;
  });
}

// Two Calibers are compatible when they normalize identically. An empty
// Caliber is compatible with nothing, including another empty one.
export function calibersMatch(a: Caliber, b: Caliber): boolean {
  const left = normalizeCaliber(a);
  return left !== "" && left === normalizeCaliber(b);
}
