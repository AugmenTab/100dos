import { describe, expect, it } from "vitest";
import type { DerivationText } from "../derivation/labels.js";
import { type DamageDraft, attackDamageRows, initialDamageDrafts } from "./apply-damage.js";
import { type DamageViewInput, damageView } from "./apply-damage-view.js";
import { autoSnapshot, sable } from "./response-test-fixtures.js";

const text = { localize: (k: string) => k, format: (k: string, d?: Record<string, string>) => `${k}(${Object.values(d ?? {}).join("|")})`, number: (n: number) => String(n) } as DerivationText;

function input(select: string[] | null = null, patch: Partial<DamageViewInput> = {}): DamageViewInput {
  const defender = sable();
  const rows = attackDamageRows(autoSnapshot(), defender);
  const drafts: DamageDraft[] = initialDamageDrafts(rows).map((d) => (select ? { ...d, selected: select.includes(d.key) } : d));
  return { defender, rows, drafts, open: new Set(), origin: "attack", action: "Fire Weapon", embedded: [], ...patch };
}

describe("the Apply Damage form", () => {
  it("shows before → after pools, the count, and — for excluded against 0 for applied", () => {
    const view = damageView(input(["1.1", "3.1"]), text);
    expect(view.context).toBe("Fire Weapon · DOS100.damage.fromAttack");
    expect(view.assumption).toBe("DOS100.damage.noDefenses");
    expect(view.pools).toEqual([
      { label: "DOS100.damage.shieldIntegrity", before: 10, after: 0, max: 60, change: "DOS100.damage.loss(10)" },
      { label: "DOS100.damage.wounds", before: 68, after: 58, max: 68, change: "DOS100.damage.loss(10)" },
    ]);
    expect(view.count).toBe("DOS100.damage.selected(2|7)");
    expect(view.rows.map((r) => [r.label, r.selected, r.shieldLost.text, r.woundsLost.text])).toEqual([
      ["1", true, "10", "0"],
      ["2", false, "—", "—"],
      ["3", true, "0", "10"],
      ["4", false, "—", "—"],
      ["6", false, "—", "—"],
      ["8", false, "—", "—"],
      ["9", false, "—", "—"],
    ]);
    expect(view.rows[0]!.woundsLost.tip).toBe("DOS100.damage.zeroTip");
    expect(view.rows[1]!.woundsLost.tip).toBe("DOS100.damage.excludedTip");
    expect(view.rows[0]!.round).toEqual({ abbr: "STD", title: "FMJ" });
    expect(view.rows[1]!.round).toEqual({ abbr: "AP", title: "Armor Piercing" });
    expect(view.canApply).toBe(true);
  });

  it("names a round by its Ammunition's own Abbreviation, Standard or not", () => {
    const snapshot = autoSnapshot();
    snapshot.tests[0]!.hits[0]!.round = { ...snapshot.tests[0]!.hits[0]!.round, name: "7.62x51mm Armor-Piercing", abbreviation: "AP", standard: true };
    snapshot.tests[2]!.hits[0]!.round = { ...snapshot.tests[2]!.hits[0]!.round, name: "7.62x51mm Tracer", abbreviation: "T", standard: false };
    const rows = attackDamageRows(snapshot, sable());
    const view = damageView(input(null, { rows, drafts: initialDamageDrafts(rows) }), text);
    expect(view.rows.map((r) => r.round.abbr).slice(0, 3)).toEqual(["AP", "AP", "T"]);
    expect(view.rows[0]!.round.title).toBe("7.62x51mm Armor-Piercing");
  });

  it("can't apply with nothing selected, or with a critical's location unchosen; never guesses Torso", () => {
    expect(damageView(input([]), text).canApply).toBe(false);
    const crit = damageView(input(["4.1"]), text);
    expect(crit.canApply).toBe(false);
    expect(crit.rows[3]!.location).toEqual({ text: "—", choose: true, corrected: false });
    expect(crit.notices).toEqual(["DOS100.damage.warning.location"]);
  });

  it("expands a row into its calculation, location correction and Special Damage by location", () => {
    const base = input(["9.1"]);
    const view = damageView({ ...base, open: new Set(["9.1"]) }, text);
    const row = view.rows[6]!;
    expect(row.expansion!.locations!.find((o) => o.selected)).toMatchObject({ value: "head" });
    expect(row.expansion!.lines.map(([k]) => k)).toEqual(expect.arrayContaining(["DOS100.damage.line.dice", "DOS100.damage.line.dr", "DOS100.damage.line.special", "DOS100.damage.line.trigger"]));
    expect(row.special).not.toBe("—");
    expect(view.specials).toEqual([`DOS100.damage.specialSummary(9|Head|${row.special})`]);
    // Moved to the Torso, the location reads corrected.
    const moved = damageView({ ...base, open: new Set(["9.1"]), drafts: base.drafts.map((d) => (d.key === "9.1" ? { ...d, location: "torso" } : d)) }, text);
    expect(moved.rows[6]!.location).toMatchObject({ text: "Torso", corrected: true });
  });
});
