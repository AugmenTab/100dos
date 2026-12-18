import { describe, expect, it } from "vitest";
import type { BodyLocationType } from "./body-location.js";
import type { LocationCondition } from "./body-state.js";
import { type DeathPrompt, type LethalCause, dismissDeathPrompt, lethalCauses, nextDeathPrompt } from "./death.js";

const part = (type: BodyLocationType, condition: LocationCondition = "healthy") => ({ type, condition });

describe("lethalCauses", () => {
  it("is the Wounds death warning, at the threshold included", () => {
    expect(lethalCauses({ woundsWarning: "death", locations: null })).toEqual(["wounds"]);
    expect(lethalCauses({ woundsWarning: "unconscious", locations: null })).toEqual([]);
    expect(lethalCauses({ woundsWarning: null, locations: null })).toEqual([]);
  });

  it("is every Head, or every Torso, Lost or Destroyed, in any mix", () => {
    const body = [part("head", "lost"), part("head", "destroyed"), part("torso", "destroyed"), part("torso", "lost"), part("arm")];
    expect(lethalCauses({ woundsWarning: null, locations: body })).toEqual(["head", "torso"]);
  });

  it("is not one Head of two, nor a Broken or Useless part, nor a limb", () => {
    const body = [part("head", "lost"), part("head"), part("torso", "broken"), part("arm", "lost"), part("leg", "destroyed")];
    expect(lethalCauses({ woundsWarning: null, locations: body })).toEqual([]);
  });

  it("is nothing for a category the anatomy lacks, or for no anatomy", () => {
    expect(lethalCauses({ woundsWarning: null, locations: [part("torso", "lost")] })).toEqual(["torso"]);
    expect(lethalCauses({ woundsWarning: null, locations: [part("head", "lost")] })).toEqual(["head"]);
    expect(lethalCauses({ woundsWarning: null, locations: [] })).toEqual([]);
    expect(lethalCauses({ woundsWarning: null, locations: null })).toEqual([]);
  });
});

describe("nextDeathPrompt", () => {
  const seen = (causes: LethalCause[], pending: LethalCause[] = []): DeathPrompt => ({ causes, pending });

  it("offers nothing on the first look, however lethal", () => {
    expect(nextDeathPrompt(undefined, ["wounds", "head"], false)).toEqual(seen(["wounds", "head"]));
  });

  it("offers a cause on entry while alive, and keeps offering it through unchanged preparations", () => {
    const entered = nextDeathPrompt(seen([]), ["wounds"], false);
    expect(entered.pending).toEqual(["wounds"]);
    expect(nextDeathPrompt(entered, ["wounds"], false).pending).toEqual(["wounds"]);
    // A second cause joins; the order is fixed.
    expect(nextDeathPrompt(seen(["head"], ["head"]), ["wounds", "head"], false).pending).toEqual(["wounds", "head"]);
  });

  it("offers nothing to the dead, and nothing on revival with the injuries unchanged", () => {
    const dead = nextDeathPrompt(seen([], []), ["wounds"], true);
    expect(dead.pending).toEqual([]);
    expect(nextDeathPrompt(dead, ["wounds"], false).pending).toEqual([]);
    // Marked dead while offered: withdrawn, and not back on revival.
    const marked = nextDeathPrompt(seen(["torso"], ["torso"]), ["torso"], true);
    expect(nextDeathPrompt(marked, ["torso"], false).pending).toEqual([]);
  });

  it("stays dismissed until the cause clears, then offers it again on re-entry", () => {
    const dismissed = dismissDeathPrompt(seen(["wounds"], ["wounds"]));
    expect(dismissed).toEqual(seen(["wounds"]));
    const still = nextDeathPrompt(dismissed, ["wounds"], false);
    expect(still.pending).toEqual([]);
    const cleared = nextDeathPrompt(still, [], false);
    expect(nextDeathPrompt(cleared, ["wounds"], false).pending).toEqual(["wounds"]);
  });

  it("drops a cause that clears while offered", () => {
    expect(nextDeathPrompt(seen(["wounds", "head"], ["wounds", "head"]), ["head"], false)).toEqual(seen(["head"], ["head"]));
  });
});
