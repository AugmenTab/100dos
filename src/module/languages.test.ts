import { beforeAll, describe, expect, it } from "vitest";
import {
  STANDARD_LANGUAGE_COST,
  STARTING_LANGUAGES,
  duplicateLanguage,
  languageAcquisitionProblems,
  languagesField,
  normalizeLanguageName,
  sortedLanguages,
} from "./languages.js";
import { fake, installFakeFoundryFields } from "../test-support/fake-fields.js";

beforeAll(installFakeFoundryFields);

const known = { a: { name: "English", xpCost: 0 }, b: { name: "Trade  Cant", xpCost: 150 } };

describe("Language constants", () => {
  it("are Mythic CU1 p.9's: one free Language, 150 XP each after", () => {
    expect(STARTING_LANGUAGES).toBe(1);
    expect(STANDARD_LANGUAGE_COST).toBe(150);
  });
});

describe("normalizeLanguageName", () => {
  it("ignores case, surrounding and repeated whitespace, and Unicode form", () => {
    expect(normalizeLanguageName("  Trade   Cant ")).toBe("trade cant");
    expect(normalizeLanguageName("Ｓangheili")).toBe("sangheili");
    expect(normalizeLanguageName("   ")).toBe("");
  });
});

describe("duplicateLanguage", () => {
  it("finds an acquired Language by normalized name, or nothing", () => {
    expect(duplicateLanguage(known, "english")).toBe("a");
    expect(duplicateLanguage(known, "trade cant")).toBe("b");
    expect(duplicateLanguage(known, "Sangheili")).toBeNull();
  });
});

describe("languageAcquisitionProblems", () => {
  it("accepts a new, nonblank name at a whole nonnegative cost, zero included", () => {
    expect(languageAcquisitionProblems(known, "Sangheili", 150)).toEqual([]);
    expect(languageAcquisitionProblems(known, "Sangheili", 0)).toEqual([]);
  });

  it("refuses a blank name, a duplicate and an invalid cost", () => {
    expect(languageAcquisitionProblems(known, "  ", 150)).toEqual(["blankName"]);
    expect(languageAcquisitionProblems(known, " ENGLISH", 150)).toEqual(["duplicate"]);
    expect(languageAcquisitionProblems(known, "Latin", -1)).toEqual(["invalidCost"]);
    expect(languageAcquisitionProblems(known, "Latin", 1.5)).toEqual(["invalidCost"]);
  });
});

describe("sortedLanguages", () => {
  it("lists by name then key, keeping the paid cost", () => {
    expect(sortedLanguages({ z: { name: "Latin", xpCost: 150 }, y: { name: "English", xpCost: 0 } })).toEqual([
      { key: "y", name: "English", xpCost: 0 },
      { key: "z", name: "Latin", xpCost: 150 },
    ]);
  });
});

describe("languagesField", () => {
  it("is a keyed record that defaults empty", () => {
    expect(fake<{ options: unknown }>(languagesField()).options).toEqual({ required: true, initial: {} });
  });
});
