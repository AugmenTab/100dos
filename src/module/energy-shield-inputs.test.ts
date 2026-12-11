import { describe, expect, it } from "vitest";
import type { EnergyShieldGrant } from "./energy-shield.js";
import { collectActorItems } from "./derivation/collect.js";
import type { EligibleShieldSource } from "./derivation/energy-shields.js";
import { change, active } from "./derivation/test-items.js";
import { currentShieldInputs } from "./energy-shield-inputs.js";
import { shieldInputFailures } from "./energy-shield-plan.js";

// The baseline snapshot covers every figure the decision dialog compares
// (maximum, Delay, Rate as the primary), so a recharge-only Change landing
// between an answer and the executor's turn makes the plan stale.

const grant = (stacking: EnergyShieldGrant["stacking"], integrity: number): EnergyShieldGrant => ({ stacking, integrity, rechargeDelay: 2, rechargeRate: 10 });
const source = (itemId: string, shield: EnergyShieldGrant): EligibleShieldSource => ({ itemId, name: itemId, img: "", grant: shield });

function actor(changes: ReturnType<typeof change>[] = []): Actor {
  const collection = collectActorItems([active("owner", "trait", { changes })], []);
  const derivation = {
    collection: { ...collection, energyShields: [source("p", grant("exclusive", 80)), source("x", grant("exclusive", 60))] },
    characteristics: { scope: new Map([["str.mod", 4]]) },
  };
  return { type: "pc", derivation } as unknown as Actor;
}

describe("currentShieldInputs: baseline", () => {
  it("records each eligible source's prospective maximum, Delay and Rate as the primary, and its grant's Integrity", () => {
    expect(currentShieldInputs(actor([change("energyShieldIntegrity", "20")]), "baseline")).toEqual({
      basis: "baseline",
      eligible: { p: "exclusive", x: "exclusive" },
      figures: { p: [100, 2, 10, 80], x: [80, 2, 10, 60] },
    });
  });

  it.each([
    ["Delay", change("energyShieldDelay", "1")],
    ["Rate", change("energyShieldRechargeRate", "5")],
  ])("a %s-only Change changes the snapshot, so the executor refuses the plan", (_figure, recharge) => {
    const planned = currentShieldInputs(actor(), "baseline")!;
    const current = currentShieldInputs(actor([recharge]), "baseline")!;
    expect(current.figures["x"]![0]).toBe(planned.figures["x"]![0]);
    expect(shieldInputFailures(planned, current)).toEqual(["the resolved figures have changed"]);
  });
});
