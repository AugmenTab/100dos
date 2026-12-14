import { describe, expect, it } from "vitest";
import { duplicateFactionTraining, factionTrainingProblems, factionTrainingRecord, sortedFactionTrainings } from "./faction-training.js";

const trainings = { a: { name: "UNSC", xpCost: 100 }, b: { name: "Covenant Empire", xpCost: 0 } };

describe("Faction Training", () => {
  it("detects duplicates by the open identity normalization", () => {
    expect(duplicateFactionTraining(trainings, " unsc ")).toBe("a");
    expect(duplicateFactionTraining(trainings, "covenant-empire")).toBe("b");
    expect(duplicateFactionTraining(trainings, "Insurrection")).toBeNull();
    expect(duplicateFactionTraining(trainings, "")).toBeNull();
  });

  it("requires a name and a whole, nonnegative cost, zero included", () => {
    expect(factionTrainingProblems(trainings, "Insurrection", 0)).toEqual([]);
    expect(factionTrainingProblems(trainings, "  ", 0)).toEqual(["blankName"]);
    expect(factionTrainingProblems(trainings, "UNSC", 0)).toEqual(["duplicate"]);
    expect(factionTrainingProblems(trainings, "Insurrection", -1)).toEqual(["invalidCost"]);
    expect(factionTrainingProblems(trainings, "Insurrection", 1.5)).toEqual(["invalidCost"]);
  });

  it("keeps the authored name, tidied, with what was paid", () => {
    expect(factionTrainingRecord("  Office of  Naval Intelligence ", 25)).toEqual({ name: "Office of Naval Intelligence", xpCost: 25 });
  });

  it("sorts by name for display", () => {
    expect(sortedFactionTrainings(trainings).map((t) => t.name)).toEqual(["Covenant Empire", "UNSC"]);
  });
});
