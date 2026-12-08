import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { derivationNotices } from "./derivation-notices.js";

const en = JSON.parse(readFileSync("src/lang/en.json", "utf8")) as Record<string, unknown>;
const lookup = (key: string) => key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en);
const format = (key: string, data: Record<string, string>) =>
  String(lookup(key) ?? key).replace(/\{(\w+)\}/g, (_, name: string) => data[name] ?? "");

describe("derivationNotices", () => {
  it("localizes each diagnostic with its Item's name, target and detail, without repeats", () => {
    const names = new Map([["vest", "Combat Vest"], ["gift", "Gift"]]);
    const notices = derivationNotices(
      [
        { code: "formulaSyntax", itemId: "gift", target: "str", detail: "2 +" },
        { code: "armorRegionUnmatched", itemId: "vest", detail: "Wing" },
        { code: "armorRegionUnmatched", itemId: "vest", detail: "Wing" },
        { code: "missingAnatomy" },
      ],
      (id) => names.get(id),
      format,
    );
    expect(notices).toEqual([
      "Gift's Change to str has a formula that can't be read (2 +); it is ignored.",
      "Combat Vest's region Wing matches no Body Location; it protects nothing until assigned.",
      "No active Race or Soldier Type supplies Body Locations.",
    ]);
  });

  it("falls back to the Item id when the Item is gone, and is empty for a clean preparation", () => {
    expect(derivationNotices([{ code: "grantCycle", itemId: "x1" }], () => undefined, format)).toEqual([
      "x1 is part of a loop of granted Items, so it doesn't contribute.",
    ]);
    expect(derivationNotices([], () => undefined, format)).toEqual([]);
  });
});
