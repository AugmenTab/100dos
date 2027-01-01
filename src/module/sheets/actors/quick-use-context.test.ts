import { describe, expect, it } from "vitest";
import { collectActorItems } from "../../derivation/collect.js";
import type { Diagnostics } from "../../derivation/diagnostics.js";
import { physicalView, view } from "../../derivation/test-items.js";
import { quickUseRows, rowUse, usableActionIds } from "./quick-use-context.js";

const actions = { pinned: true, items: { go: { id: "go", name: "Go" } } };
const format = (key: string, data: Record<string, string>) => [key, ...Object.values(data)].join("|");

function rows(items: ReturnType<typeof view>[]) {
  const diagnostics: Diagnostics = [];
  return quickUseRows(collectActorItems(items, diagnostics), format);
}

describe("a row's Use Actions control", () => {
  const passive = { activation: { type: "passive" } };
  const half = { activation: { type: "half" } };

  it("uses the one usable Action, whatever passive ones come first, names none of several, to be chosen, and is absent with none", () => {
    expect(usableActionIds({ aura: passive, strike: half })).toEqual(["strike"]);
    expect(rowUse({ aura: passive, strike: half })).toEqual({ actionId: "strike" });
    expect(rowUse({ strike: half, treat: half })).toEqual({ actionId: null });
    expect([rowUse({ aura: passive }), rowUse({})]).toEqual([null, null]);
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
      physicalView("knives", "weapon", { system: { stacking: { type: "stack", quantity: 0 }, ammunition: { type: "none" }, actions } }),
      view("unpinned", "ability", { system: { active: true, actions: { ...actions, pinned: false } } }),
    ]);
    expect(result.map(({ id, unavailable, tooltip }) => ({ id, unavailable, tooltip }))).toEqual([
      { id: "drill", unavailable: true, tooltip: "DOS100.action.uses.unavailable|drill" },
      { id: "flare", unavailable: true, tooltip: "DOS100.gear.errors.useExhausted|flare" },
      { id: "knives", unavailable: true, tooltip: "DOS100.gear.errors.useExhausted|knives" },
      { id: "off", unavailable: true, tooltip: "DOS100.action.uses.unavailable|off" },
      { id: "ready", unavailable: false, tooltip: "ready" },
    ]);
  });

  it("reads an Effect as on, switched off, or suppressed by what grants it, each saying what a click does", () => {
    const parent = view("parent", "ability", { system: { active: false }, grant: { childItemIds: ["granted", "both"] } });
    const result = rows([
      view("on", "effect", { system: { active: true, actions } }),
      view("off", "effect", { system: { active: false, actions } }),
      view("granted", "effect", { system: { active: true, actions }, grant: { grantedBy: "parent" } }),
      view("both", "effect", { system: { active: false, actions }, grant: { grantedBy: "parent" } }),
      parent,
    ]);
    const said = (id: string, key: string, suppressed: boolean) => ({ id, unavailable: true, suppressed, tooltip: `DOS100.pc.dashboard.quickUse.${key}`, label: `DOS100.pc.dashboard.quickUse.${key}` });
    expect(result.map(({ id, unavailable, suppressed, tooltip, label }) => ({ id, unavailable, suppressed, tooltip, label }))).toEqual([
      said("both", "disabledUnder|both|parent", false),
      said("granted", "suppressed|granted|parent", true),
      said("off", "disabled|off", false),
      { id: "on", unavailable: false, suppressed: false, tooltip: "on", label: "on" },
    ]);
  });

  it("hovers a Weapon by its Nickname, or else its name, and an Ability a Weapon grants by that Weapon and its own name", () => {
    const weapon = (id: string, nickname: string, child: string) => physicalView(id, "weapon", { name: "M395 DMR", equipped: true, system: { nickname, actions }, grant: { childItemIds: [child] } });
    const result = rows([
      weapon("named", "Rattlesnake", "scope"),
      weapon("plain", "", "bipod"),
      view("scope", "ability", { name: "Steady Aim", system: { active: true, actions }, grant: { grantedBy: "named" } }),
      view("bipod", "ability", { name: "Brace", system: { active: true, actions }, grant: { grantedBy: "plain" } }),
      // Names a parent that doesn't grant it: its own name alone.
      view("stray", "ability", { name: "Stray", system: { active: true, actions }, grant: { grantedBy: "named" } }),
    ]);
    expect(Object.fromEntries(result.map(({ id, name, tooltip }) => [id, [name, tooltip]]))).toEqual({
      named: ["M395 DMR", "Rattlesnake"],
      plain: ["M395 DMR", "M395 DMR"],
      scope: ["Steady Aim", "Rattlesnake · Steady Aim"],
      bipod: ["Brace", "M395 DMR · Brace"],
      stray: ["Stray", "Stray"],
    });
  });
});
