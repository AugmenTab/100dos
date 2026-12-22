import { describe, expect, it } from "vitest";
import { collectActorItems } from "../derivation/collect.js";
import { active, note } from "../derivation/test-items.js";
import { conditionalContributions, noteRows, parseModifierInput, postedNoteLines, signedModifier, standingConditionals, testNotes } from "./conditionals.js";

// Two Items of one name, one with two rows that read alike, a reminder, an
// explicit zero, a row from before Modifiers existed and an inactive Item.
const index = collectActorItems(
  [
    active("a", "ability", {
      name: "Eagle Eye",
      notes: [
        note("perTests", "Visual", { id: "one", modifier: 10 }),
        note("perTests", "Visual", { id: "two", modifier: 10 }),
        note("allCharacteristicTests", "In dim light", { id: "dim", modifier: -10 }),
      ],
    }),
    active("b", "ability", { name: "Eagle Eye", notes: [note("perTests", "Visual", { id: "one", modifier: 10 })] }),
    active("c", "trait", { name: "Lenses", notes: [note("perTests", "Magnified", { id: "zero", modifier: 0 }), note("perTests", "+10 when calm", { id: "old" }), note("perTests", " ", { id: "blank", modifier: null }), note("perTests", "", { id: "bare", modifier: 5 })] }),
    active("d", "trait", { name: "Off", notes: [note("perTests", "Never", { id: "off", modifier: 50 })], system: { active: false } }),
  ],
  [],
).conditionalNotes;
const notes = testNotes(index, ["perTests", "allCharacteristicTests", "perTests"]);

describe("a Test's Conditionals", () => {
  it("lists each contributing row once, whatever keys match it, keeping same-named Items and rows apart", () => {
    expect(notes.map((n) => [n.key, n.modifier])).toEqual([
      ["a:one", 10],
      ["a:two", 10],
      ["b:one", 10],
      ["c:bare", 5],
      ["c:old", null],
      ["c:zero", 0],
      ["a:dim", -10],
    ]);
  });

  it("adds only what is chosen, each named by its source alone, zero included", () => {
    expect(conditionalContributions(notes, [])).toEqual([]);
    expect(conditionalContributions(notes, ["a:two", "a:dim", "c:zero", "c:old", "gone:x"])).toEqual([
      { label: "Eagle Eye", value: 10, key: "a:two", itemId: "a" },
      { label: "Lenses", value: 0, key: "c:zero", itemId: "c" },
      { label: "Eagle Eye", value: -10, key: "a:dim", itemId: "a" },
    ]);
  });

  it("drops a choice that no longer applies, so it doesn't return with the same Test", () => {
    const elsewhere = testNotes(index, ["allCharacteristicTests"]);
    const kept = standingConditionals(elsewhere, ["a:one", "a:dim"]);
    expect(kept).toEqual(["a:dim"]);
    expect(standingConditionals(notes, kept)).toEqual(["a:dim"]);
  });

  it("shows the value apart from the text, and posts it only where it was applied", () => {
    const rows = noteRows(notes, ["a:one"]);
    expect(rows[0]).toEqual({ key: "a:one", source: "Eagle Eye", text: "Visual", value: "+10", selected: true });
    expect(rows[4]).toEqual({ key: "c:old", source: "Lenses", text: "+10 when calm", value: null, selected: false });
    expect(postedNoteLines(notes, ["a:one", "c:bare", "c:zero"])).toEqual(["Eagle Eye: Visual +10", "Eagle Eye: Visual", "Eagle Eye: Visual", "Lenses: +5", "Lenses: +10 when calm", "Lenses: Magnified 0", "Eagle Eye: In dim light"]);
    expect([10, -10, 0].map(signedModifier)).toEqual(["+10", "−10", "0"]);
  });
});

describe("the Modifier field", () => {
  it("reads blank as a reminder and zero as zero, and refuses anything but a whole signed number", () => {
    expect(["", "  ", "0", "-0", "+10", "-10", "7"].map(parseModifierInput)).toEqual([null, null, 0, 0, 10, -10, 7]);
    for (const text of ["1.5", "1e2", "@per.mod", "ten", "+", "99999999999999999999"]) expect(parseModifierInput(text)).toBe("invalid");
  });
});
