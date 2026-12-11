import { describe, expect, it } from "vitest";
import type { EnergyShieldGrant, EnergyShieldsSource } from "../energy-shield.js";
import { collectActorItems } from "../derivation/collect.js";
import { type EligibleShieldSource, type ShieldContext, prepareEnergyShields, prospectivePrimaryStatistics } from "../derivation/energy-shields.js";
import { PLAIN_TEXT, derivationLabels } from "../derivation/labels.js";
import { active, change } from "../derivation/test-items.js";
import { shieldDashboard, shieldDecisionContext, shieldGrantRow, shieldItemStatus, shieldSourceRows } from "./energy-shield-context.js";

const grant = (stacking: EnergyShieldGrant["stacking"], integrity: number, rechargeDelay = 2, rechargeRate = 10): EnergyShieldGrant => ({ stacking, integrity, rechargeDelay, rechargeRate });
const source = (itemId: string, shield: EnergyShieldGrant): EligibleShieldSource => ({ itemId, name: itemId, img: "", grant: shield });

function context(changes: ReturnType<typeof change>[] = []): ShieldContext {
  const collection = collectActorItems([active("owner", "trait", { changes })], []);
  return { changes: collection.changes, scope: new Map(), labels: derivationLabels(PLAIN_TEXT), diagnostics: [] };
}

const state = (primarySourceId: string | null, sources: EnergyShieldsSource["sources"]): EnergyShieldsSource => ({ primarySourceId, sources });

const eligible = [source("armor", grant("exclusive", 80)), source("halo", grant("stackable", 25)), source("spare", grant("exclusive", 60)), source("ring", grant("overshieldOnly", 10, 0, 0))];

describe("shieldDashboard", () => {
  it("is absent while nothing protects the Actor", () => {
    expect(shieldDashboard(prepareEnergyShields([], state(null, {}), context()))).toBeNull();
  });

  it("shows the primary with the Overshield beside it, and lists every participating source", () => {
    const stage = prepareEnergyShields(eligible, state("armor", { armor: { integrity: 45, remainingDelay: 1 }, halo: { integrity: 20, remainingDelay: 0 }, ring: { integrity: 10, remainingDelay: 0 } }), context());
    const dashboard = shieldDashboard(stage)!;
    expect(dashboard.primary).toMatchObject({ itemId: "armor", integrity: 45, remainingDelay: 1 });
    expect(dashboard.primary!.maximum.value).toBe(80);
    expect(dashboard.overshield).toEqual({ value: 30, max: 35 });
    expect(dashboard.sources.map((s) => s.itemId)).toEqual(["armor", "halo", "ring"]);
  });

  it("has no primary when only Overshields protect", () => {
    const stage = prepareEnergyShields([source("ring", grant("overshieldOnly", 10))], state(null, { ring: { integrity: 4, remainingDelay: 0 } }), context());
    const dashboard = shieldDashboard(stage)!;
    expect(dashboard.primary).toBeNull();
    expect(dashboard.overshield).toEqual({ value: 4, max: 10 });
  });
});

describe("shieldItemStatus", () => {
  const stage = prepareEnergyShields(eligible, state("armor", { armor: { integrity: 45, remainingDelay: 0 }, halo: { integrity: 20, remainingDelay: 0 }, ring: { integrity: 10, remainingDelay: 0 } }), context());

  it("gives each source's role, and whether it can be made primary", () => {
    expect(shieldItemStatus("armor", stage)).toMatchObject({ role: "primary", integrity: 45, maximum: 80, canSelect: false });
    expect(shieldItemStatus("halo", stage)).toMatchObject({ role: "overshield", canSelect: true });
    expect(shieldItemStatus("spare", stage)).toMatchObject({ role: "unselected", integrity: null, canSelect: true });
    expect(shieldItemStatus("ring", stage)).toMatchObject({ role: "overshield", canSelect: false });
  });

  it("calls a source that doesn't contribute unavailable", () => {
    expect(shieldItemStatus("stored", stage)).toMatchObject({ role: "unavailable", canSelect: false });
  });
});

describe("dialog contexts", () => {
  it("compares the current primary with the candidate, as primaries after shield Changes", () => {
    const ctx = context([change("energyShieldIntegrity", "20")]);
    const rows = shieldDecisionContext({ kind: "replace", current: eligible[0]!, candidates: [eligible[2]!] }, { armor: { integrity: 45, remainingDelay: 0 } }, (s) => prospectivePrimaryStatistics(s, ctx));
    expect(rows.choosing).toBe(false);
    expect(rows.initial).toBe("spare");
    expect(rows.rows.map((r) => [r.itemId, r.current, r.integrity, r.maximum.value])).toEqual([
      ["armor", true, 45, 100],
      ["spare", false, 80, 80],
      // The candidate starts at its baseline: its maximum (60 + 20).
    ]);
  });

  it("offers a choice among several candidates", () => {
    const rows = shieldDecisionContext({ kind: "choose", candidates: [eligible[0]!, eligible[2]!] }, {}, (s) => prospectivePrimaryStatistics(s, context()));
    expect(rows.choosing).toBe(true);
    expect(rows.rows.map((r) => r.current)).toEqual([false, false]);
  });

  it("lists every eligible source for management, primary first", () => {
    const stage = prepareEnergyShields(eligible, state("armor", { armor: { integrity: 45, remainingDelay: 0 }, halo: { integrity: 20, remainingDelay: 0 }, ring: { integrity: 10, remainingDelay: 0 } }), context());
    expect(shieldSourceRows(stage).map((r) => [r.itemId, r.role, r.canBePrimary, r.integrity])).toEqual([
      ["armor", "primary", true, 45],
      ["halo", "overshield", true, 20],
      ["ring", "overshield", false, 10],
      ["spare", "unselected", true, null],
    ]);
  });

  it("labels a grant's stacking", () => {
    expect(shieldGrantRow(null)).toBeNull();
    expect(shieldGrantRow(grant("stackable", 5))!.stackingLabelKey).toBe("DOS100.energyShield.stacking.stackable");
  });
});
