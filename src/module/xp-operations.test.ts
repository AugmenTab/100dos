import { describe, expect, it } from "vitest";
import { CHARACTERISTIC_IDS } from "./characteristic.js";
import {
  CHARACTERISTIC_ADVANCE_COSTS,
  LUCK_UPGRADE_COST,
  MYTHIC_ADVANCE_COSTS,
  WOUND_UPGRADE_COSTS,
  type XpOperation,
  type XpOperationPlan,
  type XpOperationState,
  isXpOperationPlan,
  xpLedgerPlan,
  xpOffer,
  xpOperationPlan,
  xpPlanFailures,
  xpPlanLanded,
} from "./xp-operations.js";

function state(overrides: { advances?: number; advancement?: number; available?: string; mythic?: number | null; mythicAdvances?: number; wounds?: number; luck?: number } = {}): XpOperationState {
  const characteristics = Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, { advances: 0 }])) as XpOperationState["source"]["characteristics"];
  const prepared = Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, { available: "present", advancement: 0 }])) as XpOperationState["prepared"]["characteristics"];
  characteristics.str = { advances: overrides.advances ?? 0 };
  prepared.str = { available: overrides.available ?? "present", advancement: overrides.advancement ?? overrides.advances ?? 0 };
  return {
    source: {
      characteristics,
      mythicAdvances: { str: overrides.mythicAdvances ?? 0, tou: 0, agi: 0 },
      wounds: { upgrades: overrides.wounds ?? 0 },
      luck: { purchased: overrides.luck ?? 0 },
      languages: { eng: { name: "English", xpCost: 0 }, san: { name: "Sangheili", xpCost: 150 } },
      weaponTrainings: { basic: { xpCost: 0 } },
      factionTrainings: { unsc: { name: "UNSC", xpCost: 100 } },
    },
    prepared: {
      characteristics: prepared,
      mythicCharacteristics: { str: overrides.mythic === null ? null : { advancement: overrides.mythic ?? overrides.mythicAdvances ?? 0 }, tou: null, agi: null },
    },
  };
}

const meta = { description: "Strength: Rookie", recordedBy: "user1", id: "entry1", now: 1000 };
const str = (direction: "purchase" | "refund"): XpOperation => ({ kind: "characteristic", id: "str", direction });
const plan = (s: XpOperationState, op: XpOperation, amount = 100) => {
  const result = xpOperationPlan(s, op, amount, meta);
  if (!result.ok) throw new Error(result.error.reason);
  return result.value;
};

describe("default schedules", () => {
  it("are the agreed tiers", () => {
    expect(CHARACTERISTIC_ADVANCE_COSTS).toEqual([200, 400, 800, 1200, 1600]);
    expect(MYTHIC_ADVANCE_COSTS).toEqual([400, 800]);
    expect(WOUND_UPGRADE_COSTS).toEqual([500, 750, 1250, 2000, 3000]);
    expect(LUCK_UPGRADE_COST).toBe(1500);
  });
});

describe("xpOffer: ordinary Characteristics", () => {
  it("prices the next tier from the applied count, granted advancements included", () => {
    expect(xpOffer(state(), str("purchase"))).toEqual({ ok: true, value: { tier: 0, defaultCost: 200 } });
    // Two granted, one purchased: the next is the fourth tier.
    expect(xpOffer(state({ advances: 1, advancement: 3 }), str("purchase"))).toEqual({ ok: true, value: { tier: 3, defaultCost: 1200 } });
  });

  it("refuses a purchase at five applied, and on an unavailable Characteristic", () => {
    expect(xpOffer(state({ advances: 0, advancement: 5 }), str("purchase"))).toMatchObject({ ok: false, error: { reason: "full" } });
    expect(xpOffer(state({ available: "absent" }), str("purchase"))).toMatchObject({ ok: false, error: { reason: "stale" } });
    expect(xpOffer(state({ available: "incomplete" }), str("purchase"))).toMatchObject({ ok: false });
  });

  it("refunds only purchased advancements, defaulting to the removed tier's cost", () => {
    expect(xpOffer(state({ advances: 0, advancement: 2 }), str("refund"))).toMatchObject({ ok: false, error: { reason: "empty" } });
    expect(xpOffer(state({ advances: 1, advancement: 3 }), str("refund"))).toEqual({ ok: true, value: { tier: 2, defaultCost: 800 } });
  });
});

describe("xpOffer: Mythic, Wounds, Luck and Languages", () => {
  it("offers two Mythic tiers only while the Mythic Characteristic exists", () => {
    expect(xpOffer(state({ mythic: 0 }), { kind: "mythic", id: "str", direction: "purchase" })).toEqual({ ok: true, value: { tier: 0, defaultCost: 400 } });
    expect(xpOffer(state({ mythicAdvances: 2 }), { kind: "mythic", id: "str", direction: "purchase" })).toMatchObject({ ok: false, error: { reason: "full" } });
    expect(xpOffer(state({ mythic: null, mythicAdvances: 1 }), { kind: "mythic", id: "str", direction: "purchase" })).toMatchObject({ ok: false });
    expect(xpOffer(state({ mythicAdvances: 2 }), { kind: "mythic", id: "str", direction: "refund" })).toEqual({ ok: true, value: { tier: 1, defaultCost: 800 } });
  });

  it("walks the Wound tiers in order and caps at five; Luck at seven", () => {
    expect(xpOffer(state({ wounds: 2 }), { kind: "wounds", direction: "purchase" })).toEqual({ ok: true, value: { tier: 2, defaultCost: 1250 } });
    expect(xpOffer(state({ wounds: 2 }), { kind: "wounds", direction: "refund" })).toEqual({ ok: true, value: { tier: 1, defaultCost: 750 } });
    expect(xpOffer(state({ wounds: 5 }), { kind: "wounds", direction: "purchase" })).toMatchObject({ ok: false, error: { reason: "full" } });
    expect(xpOffer(state({ luck: 6 }), { kind: "luck", direction: "purchase" })).toEqual({ ok: true, value: { tier: 6, defaultCost: 1500 } });
    expect(xpOffer(state({ luck: 7 }), { kind: "luck", direction: "purchase" })).toMatchObject({ ok: false, error: { reason: "full" } });
    expect(xpOffer(state(), { kind: "luck", direction: "refund" })).toMatchObject({ ok: false, error: { reason: "empty" } });
  });

  it("refuses a duplicate or blank Language, and refunds what was paid", () => {
    const acquire = (name: string, xpCost = 150): XpOperation => ({ kind: "language", direction: "purchase", key: "new", language: { name, xpCost } });
    expect(xpOffer(state(), acquire("Latin"))).toEqual({ ok: true, value: { tier: null, defaultCost: 150 } });
    expect(xpOffer(state(), acquire(" sangheili "))).toMatchObject({ ok: false, error: { reason: "alreadyInstalled" } });
    expect(xpOffer(state(), acquire("  "))).toMatchObject({ ok: false, error: { reason: "invalidAmount" } });
    expect(xpOffer(state(), { kind: "language", direction: "refund", key: "san" })).toEqual({ ok: true, value: { tier: null, defaultCost: 150 } });
    expect(xpOffer(state(), { kind: "language", direction: "refund", key: "gone" })).toMatchObject({ ok: false, error: { reason: "notFound" } });
  });
});

describe("xpOperationPlan", () => {
  it("increments the personal count and expects what the decision relied on", () => {
    const p = plan(state({ advances: 1, advancement: 3 }), str("purchase"), 1200);
    expect(p.set).toEqual({ "characteristics.str.advances": 2 });
    expect(p.expect).toEqual([
      { on: "source", path: "characteristics.str.advances", value: 1 },
      { on: "prepared", path: "characteristics.str.available", value: "present" },
      { on: "prepared", path: "characteristics.str.advancement", value: 3 },
    ]);
    expect(p.entry).toEqual({ id: "entry1", type: "purchase", description: "Strength: Rookie", value: 1200, recordedBy: "user1", worldTime: null, realTime: 1000 });
  });

  it("decrements on a refund and records a refund entry at the edited amount", () => {
    const p = plan(state({ wounds: 3 }), { kind: "wounds", direction: "refund" }, 0);
    expect(p.set).toEqual({ "wounds.upgrades": 2 });
    expect(p.entry).toMatchObject({ type: "refund", value: 0 });
  });

  it("records a Language with the amount actually paid, and removes one by key", () => {
    const acquired = plan(state(), { kind: "language", direction: "purchase", key: "lat", language: { name: " Latin ", xpCost: 150 } }, 0);
    expect(acquired.set).toEqual({ "languages.lat": { name: "Latin", xpCost: 0 } });
    expect(acquired.uniqueLanguage).toBe("Latin");
    const removed = plan(state(), { kind: "language", direction: "refund", key: "san" }, 150);
    expect(removed.remove).toEqual(["languages.san"]);
    expect(removed.expect).toEqual([{ on: "source", path: "languages.san", value: { name: "Sangheili", xpCost: 150 } }]);
  });

  it("refuses a negative or fractional amount", () => {
    expect(xpOperationPlan(state(), str("purchase"), -1, meta)).toMatchObject({ ok: false, error: { reason: "invalidAmount" } });
    expect(xpOperationPlan(state(), str("purchase"), 1.5, meta)).toMatchObject({ ok: false, error: { reason: "invalidAmount" } });
  });
});

describe("executor checks", () => {
  const source = (advances: number, languages: object = {}) => ({ characteristics: { str: { advances } }, languages, xp: { ledger: [] as object[] } });
  const prepared = (advancement: number, available = "present") => ({ characteristics: { str: { available, advancement } } });

  it("pass while the Actor is as the plan saw it", () => {
    const p = plan(state({ advances: 1, advancement: 1 }), str("purchase"));
    expect(xpPlanFailures(p, source(1), prepared(1))).toEqual([]);
  });

  it("fail when the count, availability or applied advancement changed meanwhile", () => {
    const p = plan(state({ advances: 1, advancement: 1 }), str("purchase"));
    expect(xpPlanFailures(p, source(2), prepared(2))).toHaveLength(2);
    expect(xpPlanFailures(p, source(1), prepared(1, "absent"))).toHaveLength(1);
    // A Template granting an advancement since moves the tier.
    expect(xpPlanFailures(p, source(1), prepared(2))).toHaveLength(1);
  });

  it("fail when the Language was acquired or removed meanwhile", () => {
    const acquire = plan(state(), { kind: "language", direction: "purchase", key: "lat", language: { name: "Latin", xpCost: 150 } });
    expect(xpPlanFailures(acquire, source(0, {}), {})).toEqual([]);
    expect(xpPlanFailures(acquire, source(0, { other: { name: "LATIN", xpCost: 0 } }), {})).toEqual(["Latin is already known"]);
    const remove = plan(state(), { kind: "language", direction: "refund", key: "san" });
    expect(xpPlanFailures(remove, source(0, {}), {})).toHaveLength(1);
  });

  it("confirm a landed write by its record and ledger entry", () => {
    const p = plan(state({ advances: 1, advancement: 1 }), str("purchase"));
    const after = source(2);
    expect(xpPlanLanded(p, after)).toBe(false);
    after.xp.ledger.push({ id: "entry1" });
    expect(xpPlanLanded(p, after)).toBe(true);
  });
});

describe("Weapon and Faction Training", () => {
  const weapon = (id: string, direction: "purchase" | "refund" = "purchase") => ({ kind: "weaponTraining", direction, id }) as XpOperation;
  const faction = (name: string, xpCost = 0): XpOperation => ({ kind: "factionTraining", direction: "purchase", key: "f1", training: { name, xpCost } });

  it("offers an unpurchased Weapon Training at its standard cost and refunds what was paid", () => {
    expect(xpOffer(state(), weapon("infantry"))).toEqual({ ok: true, value: { tier: null, defaultCost: 200 } });
    expect(xpOffer(state(), weapon("basic"))).toMatchObject({ ok: false, error: { reason: "alreadyInstalled" } });
    expect(xpOffer(state(), weapon("pistols"))).toMatchObject({ ok: false, error: { reason: "notFound" } });
    expect(xpOffer(state(), weapon("basic", "refund"))).toEqual({ ok: true, value: { tier: null, defaultCost: 0 } });
    expect(xpOffer(state(), weapon("heavy", "refund"))).toMatchObject({ ok: false, error: { reason: "notFound" } });
  });

  it("records a Weapon Training under its id at the edited amount, a second acquisition being stale", () => {
    const p = plan(state(), weapon("advanced"), 0);
    expect(p.set).toEqual({ "weaponTrainings.advanced": { xpCost: 0 } });
    expect(p.expect).toEqual([{ on: "source", path: "weaponTrainings.advanced", value: undefined }]);
    expect(isXpOperationPlan(p)).toBe(true);
    // Another client acquired it first.
    expect(xpPlanFailures(p, { weaponTrainings: { advanced: { xpCost: 300 } } }, {})).toHaveLength(1);
    const refund = plan(state(), weapon("basic", "refund"), 0);
    expect(refund.remove).toEqual(["weaponTrainings.basic"]);
    expect(isXpOperationPlan(refund)).toBe(true);
  });

  it("acquires a free-form Faction Training, refusing a normalized duplicate, now or by the executor's turn", () => {
    expect(xpOffer(state(), faction("Insurrection", 50))).toEqual({ ok: true, value: { tier: null, defaultCost: 50 } });
    expect(xpOffer(state(), faction(" unsc "))).toMatchObject({ ok: false, error: { reason: "alreadyInstalled" } });
    expect(xpOffer(state(), faction("   "))).toMatchObject({ ok: false, error: { reason: "invalidAmount" } });
    const p = plan(state(), faction("  Office of  Naval Intelligence ", 0), 75);
    expect(p.set).toEqual({ "factionTrainings.f1": { name: "Office of Naval Intelligence", xpCost: 75 } });
    expect(p.uniqueFaction).toBe("Office of Naval Intelligence");
    expect(isXpOperationPlan(p)).toBe(true);
    expect(xpPlanFailures(p, { factionTrainings: {} }, {})).toEqual([]);
    expect(xpPlanFailures(p, { factionTrainings: { other: { name: "office-of-naval-intelligence", xpCost: 0 } } }, {})).toHaveLength(1);
    const refund = plan(state(), { kind: "factionTraining", direction: "refund", key: "unsc" }, 100);
    expect(refund.remove).toEqual(["factionTrainings.unsc"]);
    expect(refund.expect).toEqual([{ on: "source", path: "factionTrainings.unsc", value: { name: "UNSC", xpCost: 100 } }]);
  });

  it("confirms a landed Training record", () => {
    const p = plan(state(), weapon("melee"), 150);
    expect(xpPlanLanded(p, { xp: { ledger: [{ id: "entry1" }] }, weaponTrainings: { melee: { xpCost: 150 } } })).toBe(true);
    expect(xpPlanLanded(p, { xp: { ledger: [{ id: "entry1" }] }, weaponTrainings: {} })).toBe(false);
  });

  it("refuses Training records outside the registry or malformed", () => {
    const base = plan(state(), str("purchase"));
    expect(isXpOperationPlan({ ...base, set: { "weaponTrainings.pistols": { xpCost: 1 } } })).toBe(false);
    expect(isXpOperationPlan({ ...base, set: { "weaponTrainings.basic": { xpCost: 1, extra: true } } })).toBe(false);
    expect(isXpOperationPlan({ ...base, set: { "factionTrainings.x": { name: " ", xpCost: 0 } } })).toBe(false);
    expect(isXpOperationPlan({ ...base, uniqueFaction: 3 as never })).toBe(false);
  });
});

describe("isXpOperationPlan", () => {
  const valid = (): XpOperationPlan => plan(state(), str("purchase"));

  it("accepts a plan the planner built", () => {
    expect(isXpOperationPlan(valid())).toBe(true);
    expect(isXpOperationPlan(plan(state(), { kind: "language", direction: "refund", key: "san" }))).toBe(true);
  });

  it("refuses writes outside XP-operation records, several records, or a bad entry", () => {
    expect(isXpOperationPlan({ ...valid(), set: { "xp.ledger": 1 } })).toBe(false);
    expect(isXpOperationPlan({ ...valid(), set: { "characteristics.str.creation": 1 } })).toBe(false);
    expect(isXpOperationPlan({ ...valid(), set: { "wounds.upgrades": 1, "luck.purchased": 1 } })).toBe(false);
    expect(isXpOperationPlan({ ...valid(), set: { "languages.x": { name: "", xpCost: 0 } } })).toBe(false);
    expect(isXpOperationPlan({ ...valid(), entry: { ...valid().entry, value: -5 } })).toBe(false);
    expect(isXpOperationPlan({ ...valid(), entry: { ...valid().entry, type: "bonus" as never } })).toBe(false);
    expect(isXpOperationPlan(null)).toBe(false);
  });
});

describe("xpLedgerPlan: the other first-party ledger appends", () => {
  const meta = { recordedBy: "u1", id: "e1", now: 5 };
  const ledgerPlan = (change = {}, type: "reward" | "purchase" | "refund" = "purchase", value = 100) => {
    const result = xpLedgerPlan({ type, description: "d", value }, meta, change);
    if (!result.ok) throw new Error(result.error.reason);
    return result.value;
  };

  it("builds a manual entry alone, a reward included", () => {
    const p = ledgerPlan({}, "reward", 500);
    expect(p).toMatchObject({ set: {}, remove: [], expect: [], entry: { id: "e1", type: "reward", value: 500, recordedBy: "u1", worldTime: null, realTime: 5 } });
    expect(isXpOperationPlan(p)).toBe(true);
    expect(xpLedgerPlan({ type: "reward", description: "d", value: 1.5 }, meta)).toMatchObject({ ok: false, error: { reason: "invalidAmount" } });
  });

  it("carries a Skill or Education training, an acquired Education or its removal, refusing other records", () => {
    const skill = ledgerPlan({ set: { "skills.survival.training": "plus10" }, expect: [{ on: "source", path: "skills.survival.training", value: "trained" }] });
    expect(isXpOperationPlan(skill)).toBe(true);
    expect(isXpOperationPlan(ledgerPlan({ set: { "skills.survival.training": "plus30" } }))).toBe(false);
    expect(isXpOperationPlan(ledgerPlan({ set: { "educations.tracking.training": "plus10" } }))).toBe(true);
    expect(isXpOperationPlan(ledgerPlan({ set: { "educations.tracking": { name: "Tracking", training: "plus5" } } }))).toBe(true);
    expect(isXpOperationPlan(ledgerPlan({ set: { "educations.tracking": { name: "Tracking", training: "plus99" } } }))).toBe(false);
    expect(isXpOperationPlan(ledgerPlan({ remove: ["educations.tracking"] }))).toBe(true);
    expect(isXpOperationPlan(ledgerPlan({ remove: ["skills.survival"] }))).toBe(false);
    expect(isXpOperationPlan(ledgerPlan({ set: { "skills.survival.name": "Hacked" } }))).toBe(false);
    expect(isXpOperationPlan(ledgerPlan({ set: { "skills.survival.training": "plus10" }, remove: ["educations.tracking"] }))).toBe(false);
  });

  it("is stale when the training the user changed from has changed", () => {
    const p = ledgerPlan({ set: { "skills.survival.training": "plus10" }, expect: [{ on: "source", path: "skills.survival.training", value: "trained" }] });
    expect(xpPlanFailures(p, { skills: { survival: { training: "trained" } } }, {})).toEqual([]);
    expect(xpPlanFailures(p, { skills: { survival: { training: "plus20" } } }, {})).toHaveLength(1);
  });

  it("confirms an acquired Education by presence, whatever its data model added", () => {
    const p = ledgerPlan({ set: { "educations.tracking": { name: "Tracking", training: "plus5" } } });
    expect(xpPlanLanded(p, { xp: { ledger: [{ id: "e1" }] }, educations: { tracking: { name: "Tracking", training: "plus5", pinned: false } } })).toBe(true);
    expect(xpPlanLanded(p, { xp: { ledger: [{ id: "e1" }] }, educations: {} })).toBe(false);
  });
});
