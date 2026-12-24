import { describe, expect, it } from "vitest";
import { collectActorItems } from "../../derivation/collect.js";
import type { Diagnostics } from "../../derivation/diagnostics.js";
import { physicalView, view } from "../../derivation/test-items.js";
import { actionChoices, quickUseRows, rowUse, usableActionIds } from "./quick-use-context.js";

const actions = { pinned: true, items: { go: { id: "go", name: "Go" } } };
const format = (key: string, data: Record<string, string>) => `${key}|${data["name"]}`;

function rows(items: ReturnType<typeof view>[]) {
  const diagnostics: Diagnostics = [];
  return quickUseRows(collectActorItems(items, diagnostics), format);
}

describe("a row's Use Actions control", () => {
  const passive = { activation: { type: "passive" } };
  const half = { activation: { type: "half" } };

  it("uses the one usable Action, whatever passive ones come first, never guesses among several, and is absent with none", () => {
    expect(usableActionIds({ aura: passive, strike: half })).toEqual(["strike"]);
    expect(rowUse({ aura: passive, strike: half })).toEqual({ actionId: "strike", reason: null });
    expect(rowUse({ strike: half, treat: half })).toEqual({ actionId: null, reason: "DOS100.item.table.useSeveral" });
    expect([rowUse({ aura: passive }), rowUse({})]).toEqual([null, null]);
  });

  it("offers every usable Action by name and type to choose from, in the Item's own order", () => {
    const action = (name: string, type: string, activation = half) => ({ name, type, ...activation });
    expect(actionChoices({ stab: action("Knife Attack", "meleeAttack"), aura: action("Aura", "other", passive), throw: action("Thrown Attack", "thrownAttack") })).toEqual([
      { id: "stab", name: "Knife Attack", typeKey: "DOS100.action.type.meleeAttack" },
      { id: "throw", name: "Thrown Attack", typeKey: "DOS100.action.type.thrownAttack" },
    ]);
  });
});

describe("Quick Use rows", () => {
  it("keeps every pinned Item, marking the ones whose Actions can't be used now and saying why", () => {
    const harness = physicalView("harness", "armor", { equipped: false, grant: { childItemIds: ["drill"] } });
    const result = rows([
      view("ready", "ability", { system: { active: true, actions } }),
      view("off", "ability", { system: { active: false, actions } }),
      // Active itself, but a child of an Armor that isn't worn.
      view("drill", "ability", { system: { active: true, actions }, grant: { grantedBy: "harness" } }),
      harness,
      physicalView("flare", "gear", { system: { stacking: { type: "stack", quantity: 0 }, actions } }),
      view("unpinned", "ability", { system: { active: true, actions: { ...actions, pinned: false } } }),
    ]);
    expect(result.map(({ id, unavailable, tooltip }) => ({ id, unavailable, tooltip }))).toEqual([
      { id: "drill", unavailable: true, tooltip: "DOS100.action.uses.unavailable|drill" },
      { id: "flare", unavailable: true, tooltip: "DOS100.gear.errors.useExhausted|flare" },
      { id: "off", unavailable: true, tooltip: "DOS100.action.uses.unavailable|off" },
      { id: "ready", unavailable: false, tooltip: "ready" },
    ]);
  });

  it("reads an Effect by its effective activation: off, held off by its granting Item, or on", () => {
    const parent = view("parent", "ability", { system: { active: false }, grant: { childItemIds: ["granted"] } });
    const result = rows([
      view("on", "effect", { system: { active: true, actions } }),
      view("off", "effect", { system: { active: false, actions } }),
      view("granted", "effect", { system: { active: true, actions }, grant: { grantedBy: "parent" } }),
      parent,
    ]);
    expect(result.map(({ id, unavailable, tooltip }) => ({ id, unavailable, tooltip }))).toEqual([
      { id: "granted", unavailable: true, tooltip: "DOS100.action.uses.unavailable|granted" },
      { id: "off", unavailable: true, tooltip: "DOS100.pc.dashboard.quickUse.inactiveEffect|off" },
      { id: "on", unavailable: false, tooltip: "on" },
    ]);
  });
});
