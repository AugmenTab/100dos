import { describe, expect, it } from "vitest";
import { CHARACTERISTIC_IDS } from "../characteristic.js";
import { emptyAdvances } from "../advances.js";
import type { ActionType } from "../items/action.js";
import { inboundAttack } from "./attacks.js";
import { derivationLabels, PLAIN_TEXT } from "./labels.js";
import { preparePc } from "./prepare-pc.js";
import { active, blankPcSource, change, type ItemOptions } from "./test-items.js";

// What a target's own Changes do to an Attack made against it.

const lineup = Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, 40]));
const race = active("race", "race", { name: "Human", system: { advances: emptyAdvances(), baseCharacteristics: lineup, baseSize: "normal", bodyLocations: {} } });

function target(...effects: { id: string; options: ItemOptions }[]) {
  const run = preparePc({ items: [race, ...effects.map(({ id, options }) => active(id, "effect", options))], source: blankPcSource() });
  const against = (type: ActionType, weapon = true) => inboundAttack({ changes: run.collection.changes, scope: run.characteristics.scope }, { type, weapon }, derivationLabels(PLAIN_TEXT));
  return { run, against };
}

const traced = { id: "traced", options: { name: "Traced", changes: [change("inboundRangedAttacks", "5")] } };

describe("inboundAttack", () => {
  it("gives a Traced target's +5 to a ranged Attack against it, and to nothing else", () => {
    const { against, run } = target(traced);
    expect(against("rangedAttack")).toEqual([{ label: "Traced", value: 5 }]);
    for (const type of ["meleeAttack", "naturalAttack", "thrownAttack", "healing", "other"] as const) expect(against(type)).toEqual([]);
    expect(run.pendingTargets).toEqual([]);
  });

  it("leaves the target's own Attacks and Tests alone", () => {
    const plain = target().run;
    const { run } = target(traced);
    expect(run.tests.characteristicTests.wfr.value).toBe(plain.tests.characteristicTests.wfr.value);
  });

  it("counts each Change that covers the Attack once, and a weapon's key only for a weapon", () => {
    const { against } = target({ id: "marked", options: { name: "Marked", changes: [change("allInboundAttacks", "10"), change("inboundWeaponAttacks", "-5"), change("inboundNaturalAttacks", "3")] } });
    expect(against("meleeAttack").map((c) => c.value)).toEqual([10, -5]);
    expect(against("naturalAttack", false).map((c) => c.value)).toEqual([10, 3]);
  });

  it("reads formulas with the target's own Characteristics, and an inactive Effect not at all", () => {
    expect(target({ id: "slow", options: { name: "Slow", changes: [change("allInboundAttacks", "@agi.mod")] } }).against("rangedAttack")).toEqual([{ label: "Slow", value: 4 }]);
    expect(target({ id: "traced", options: { ...traced.options, system: { active: false } } }).against("rangedAttack")).toEqual([]);
  });
});
