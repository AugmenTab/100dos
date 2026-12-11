import { describe, expect, it } from "vitest";
import type { EnergyShieldGrant, EnergyShieldsSource } from "../energy-shield.js";
import { collectActorItems } from "./collect.js";
import type { Diagnostics } from "./diagnostics.js";
import { type EligibleShieldSource, type ShieldContext, prepareEnergyShields, prospectivePrimaryStatistics } from "./energy-shields.js";
import { PLAIN_TEXT, derivationLabels } from "./labels.js";
import { active, change, physicalView, view } from "./test-items.js";

const grant = (stacking: EnergyShieldGrant["stacking"], integrity: number, rechargeDelay = 2, rechargeRate = 10): EnergyShieldGrant => ({ stacking, integrity, rechargeDelay, rechargeRate });

const source = (itemId: string, shield: EnergyShieldGrant, name = itemId): EligibleShieldSource => ({ itemId, name, img: "", grant: shield });

function context(changes: ReturnType<typeof change>[] = [], diagnostics: Diagnostics = []): ShieldContext {
  const owner = active("owner", "trait", { changes });
  const collection = collectActorItems([owner], diagnostics);
  return { changes: collection.changes, scope: new Map([["str.mod", 4]]), labels: derivationLabels(PLAIN_TEXT), diagnostics };
}

const state = (primarySourceId: string | null, sources: EnergyShieldsSource["sources"]): EnergyShieldsSource => ({ primarySourceId, sources });

describe("prepareEnergyShields: roles and totals", () => {
  it("gives the primary, the Overshields and the unselected exclusive sources, with totals", () => {
    const eligible = [source("p", grant("exclusive", 80)), source("a", grant("stackable", 25)), source("b", grant("overshieldOnly", 50, 0, 0)), source("x", grant("exclusive", 60))];
    const diagnostics: Diagnostics = [];
    const stage = prepareEnergyShields(eligible, state("p", { p: { integrity: 45, remainingDelay: 1 }, a: { integrity: 20, remainingDelay: 0 }, b: { integrity: 30, remainingDelay: 0 } }), context([], diagnostics));
    expect(stage.primary).toMatchObject({ itemId: "p", role: "primary", integrity: 45, remainingDelay: 1, maximum: { value: 80 } });
    expect(stage.overshields.map((s) => [s.itemId, s.integrity, s.maximum.value])).toEqual([["a", 20, 25], ["b", 30, 50]]);
    expect(stage.unselected).toEqual([expect.objectContaining({ itemId: "x", role: "unselected", integrity: null, remainingDelay: null })]);
    expect(stage.overshield).toEqual({ value: 50, max: 75 });
    expect(stage.available).toBe(95);
    expect(stage.present).toBe(true);
    expect(diagnostics).toEqual([]);
  });

  it("is absent with no participating source, and a depleted shield is present, not absent", () => {
    expect(prepareEnergyShields([], state(null, {}), context()).present).toBe(false);
    const depleted = prepareEnergyShields([source("p", grant("exclusive", 80))], state("p", { p: { integrity: 0, remainingDelay: 0 } }), context());
    expect(depleted.present).toBe(true);
    expect(depleted.primary?.integrity).toBe(0);
  });

  it("keeps Overshield-only protection without a primary", () => {
    const stage = prepareEnergyShields([source("b", grant("overshieldOnly", 50))], state(null, { b: { integrity: 50, remainingDelay: 0 } }), context());
    expect(stage.primary).toBeNull();
    expect(stage.overshield).toEqual({ value: 50, max: 50 });
    expect(stage.available).toBe(50);
    expect(stage.present).toBe(true);
  });

  it("keeps each source's own state, so two copies of one definition stay independent", () => {
    const shield = grant("stackable", 25);
    const stage = prepareEnergyShields([source("one", shield, "Booster"), source("two", shield, "Booster")], state(null, { one: { integrity: 5, remainingDelay: 0 }, two: { integrity: 25, remainingDelay: 3 } }), context());
    expect(stage.overshields.map((s) => [s.itemId, s.integrity, s.remainingDelay])).toEqual([["one", 5, 0], ["two", 25, 3]]);
  });
});

describe("prepareEnergyShields: Changes", () => {
  const eligible = [source("p", grant("exclusive", 80, 3, 15)), source("a", grant("stackable", 25, 1, 5)), source("b", grant("overshieldOnly", 50, 0, 0))];
  const sources = { p: { integrity: 80, remainingDelay: 0 }, a: { integrity: 25, remainingDelay: 0 }, b: { integrity: 50, remainingDelay: 0 } };

  it("applies each shield target to the primary only, once, with its Contributions", () => {
    const stage = prepareEnergyShields(eligible, state("p", sources), context([change("energyShieldIntegrity", "20"), change("energyShieldDelay", "-1"), change("energyShieldRechargeRate", "@str.mod")]));
    expect(stage.primary!.maximum).toEqual({ value: 100, contributions: [{ label: "DOS100.derivation.contribution.base", value: 80 }, { label: "owner", value: 20 }] });
    expect(stage.primary!.rechargeDelay.value).toBe(2);
    expect(stage.primary!.rechargeRate.value).toBe(19);
    expect(stage.overshields.map((s) => s.maximum.value)).toEqual([25, 50]);
    expect(stage.overshields.map((s) => s.rechargeRate.value)).toEqual([5, 0]);
  });

  it("keeps Integrity and Delay at least 0 and the Rate signed", () => {
    const stage = prepareEnergyShields(eligible, state("p", sources), context([change("energyShieldIntegrity", "-500"), change("energyShieldDelay", "-9"), change("energyShieldRechargeRate", "-40")]));
    expect([stage.primary!.maximum.value, stage.primary!.rechargeDelay.value, stage.primary!.rechargeRate.value]).toEqual([0, 0, -25]);
  });

  it("follows the primary role: with a stackable source primary the Changes apply to it instead", () => {
    const stage = prepareEnergyShields(eligible.slice(1), state("a", { a: sources.a, b: sources.b }), context([change("energyShieldIntegrity", "20")]));
    expect(stage.primary!.maximum.value).toBe(45);
    expect(stage.overshields.map((s) => s.maximum.value)).toEqual([50]);
  });

  it("has nothing to apply to without a primary, and creates no source", () => {
    const stage = prepareEnergyShields([], state(null, {}), context([change("energyShieldIntegrity", "20")]));
    expect(stage).toMatchObject({ primary: null, present: false, available: 0 });
  });

  it("never replenishes: a raised maximum leaves current Integrity as it was, and a lowered one doesn't trim it", () => {
    const raised = prepareEnergyShields(eligible, state("p", { ...sources, p: { integrity: 45, remainingDelay: 2 } }), context([change("energyShieldIntegrity", "20")]));
    expect([raised.primary!.integrity, raised.primary!.remainingDelay, raised.primary!.maximum.value]).toEqual([45, 2, 100]);
    const lowered = prepareEnergyShields(eligible, state("p", sources), context([change("energyShieldIntegrity", "-30")]));
    expect([lowered.primary!.integrity, lowered.primary!.maximum.value]).toEqual([80, 50]);
  });

  it("gives the same prospective figures outside a run, reporting nothing", () => {
    const diagnostics: Diagnostics = [];
    const ctx = context([change("energyShieldIntegrity", "2 +")], diagnostics);
    const before = diagnostics.length;
    expect(prospectivePrimaryStatistics(eligible[0]!, ctx).integrity.value).toBe(80);
    expect(diagnostics.length).toBe(before);
  });
});

describe("prepareEnergyShields: stale state", () => {
  it("reports and leaves out a stale primary, an Overshield-only primary, a missing state and leftover state, without failing", () => {
    const diagnostics: Diagnostics = [];
    const stale = prepareEnergyShields([source("a", grant("stackable", 25))], state("gone", { gone: { integrity: 1, remainingDelay: 0 } }), context([], diagnostics));
    expect(stale.primary).toBeNull();
    expect(stale.overshields).toEqual([]);
    expect(diagnostics.map((d) => d.code)).toEqual(["energyShieldStalePrimary", "energyShieldStateMissing", "energyShieldStaleState"]);

    const invalid: Diagnostics = [];
    const onlyOvershield = prepareEnergyShields([source("b", grant("overshieldOnly", 50))], state("b", { b: { integrity: 50, remainingDelay: 0 } }), context([], invalid));
    expect(onlyOvershield.primary).toBeNull();
    expect(onlyOvershield.overshields).toHaveLength(1);
    expect(invalid.map((d) => d.code)).toEqual(["energyShieldInvalidPrimary"]);

    const unselectedWithState: Diagnostics = [];
    prepareEnergyShields([source("x", grant("exclusive", 60))], state(null, { x: { integrity: 60, remainingDelay: 0 } }), context([], unselectedWithState));
    expect(unselectedWithState).toEqual([{ code: "energyShieldStaleState", itemId: "x" }]);
  });
});

describe("collection: shield sources", () => {
  const shield = (stacking: EnergyShieldGrant["stacking"] = "exclusive") => ({ energyShield: grant(stacking, 40) });

  it("collects only effectively contributing grants, by Item id", () => {
    const items = [
      active("z", "trait", { system: shield() }),
      view("off", "ability", { system: { active: false, ...shield() } }),
      active("plain", "trait", { system: { energyShield: null } }),
      physicalView("worn", "armor", { equipped: true, system: shield() }),
      physicalView("carried", "armor", { equipped: false, system: shield() }),
      physicalView("spent", "gear", { equipped: true, system: { ...shield(), stacking: { type: "stack", quantity: 0 } } }),
      physicalView("pack", "container", {}),
      physicalView("stored", "gear", { in: "pack", equipped: true, system: shield() }),
    ];
    expect(collectActorItems(items, []).energyShields.map((s) => s.itemId)).toEqual(["worn", "z"]);
  });

  it("follows reciprocal grant chains: a child follows its parent; a supplement stands alone", () => {
    const parent = (isActive: boolean) => view("parent", "ability", { system: { active: isActive }, grant: { childItemIds: ["child"], supplementItemIds: ["supp"] } });
    const child = active("child", "trait", { system: shield(), grant: { grantedBy: "parent" } });
    const supplement = active("supp", "trait", { system: shield("stackable"), grant: { grantedBy: "parent" } });
    // A child that names a parent which doesn't list it isn't its child.
    const stale = active("stale", "trait", { system: shield(), grant: { grantedBy: "parent" } });
    expect(collectActorItems([parent(true), child, supplement], []).energyShields.map((s) => s.itemId)).toEqual(["child", "supp"]);
    expect(collectActorItems([parent(false), child, supplement, stale], []).energyShields.map((s) => s.itemId)).toEqual(["stale", "supp"]);
  });

  it("an Item's Change to Shield Integrity doesn't make it a source", () => {
    const items = [active("t", "trait", { changes: [change("energyShieldIntegrity", "20")], system: { energyShield: null } })];
    expect(collectActorItems(items, []).energyShields).toEqual([]);
  });
});
