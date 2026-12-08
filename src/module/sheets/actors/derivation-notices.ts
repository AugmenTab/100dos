import { DIAGNOSTIC_LABEL_PREFIX, type Diagnostics } from "../../derivation/diagnostics.js";

// The preparation's diagnostics as the sheet shows them: one localized
// sentence each, naming the owning Item, the target and any detail, with
// repeats removed (several stages can report the same missing input).
// Order is the preparation's, which is deterministic.
export function derivationNotices(
  diagnostics: Diagnostics,
  itemName: (itemId: string) => string | undefined,
  format: (key: string, data: Record<string, string>) => string,
): string[] {
  const seen = new Set<string>();
  const notices: string[] = [];
  for (const diagnostic of diagnostics) {
    const item = diagnostic.itemId ? (itemName(diagnostic.itemId) ?? diagnostic.itemId) : "";
    const text = format(`${DIAGNOSTIC_LABEL_PREFIX}${diagnostic.code}`, {
      item,
      target: diagnostic.target ?? "",
      detail: diagnostic.detail ?? "",
    });
    if (seen.has(text)) continue;
    seen.add(text);
    notices.push(text);
  }
  return notices;
}
