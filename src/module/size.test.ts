import { beforeAll, describe, expect, it } from "vitest";
import { SIZES, isSize, sizeField, sizeTooltipRows } from "./size.js";
import { FakeField, fake, installFakeFoundryFields } from "../test-support/fake-fields.js";

beforeAll(installFakeFoundryFields);

describe("SIZES", () => {
  it("lists every Size category, smallest to largest", () => {
    expect(SIZES).toEqual([
      "mini",
      "small",
      "normal",
      "large",
      "huge",
      "hulking",
      "giant",
      "immense",
      "massive",
      "great",
      "monumental",
      "colossal",
      "vast",
      "unscalable",
    ]);
  });
});

describe("isSize", () => {
  it("accepts known categories only", () => {
    expect(isSize("normal")).toBe(true);
    expect(isSize("Normal")).toBe(false);
    expect(isSize("")).toBe(false);
    expect(isSize(null)).toBe(false);
  });
});

describe("sizeField", () => {
  it("a required Size defaults to normal and is not nullable", () => {
    expect(fake<FakeField>(sizeField({ nullable: false })).options).toEqual({
      required: true,
      blank: false,
      nullable: false,
      initial: "normal",
      choices: SIZES,
    });
  });

  it("a nullable Size defaults to null", () => {
    expect(fake<FakeField>(sizeField({ nullable: true })).options).toMatchObject({ nullable: true, initial: null });
  });
});

describe("sizeTooltipRows", () => {
  const text = {
    localize: (key: string) => key.replace("DOS100.size.", ""),
    format: (_key: string, data: Record<string, string>) => `${data.source} (Base)`,
    signed: (value: number) => (value > 0 ? `+${value}` : String(value)),
  };

  it("lists the base category and its source, then each signed step", () => {
    const rows = sizeTooltipRows({ base: { value: "large", source: "Spartan-II" }, contributions: [{ label: "Mjolnir", value: 1 }, { label: "Shrink", value: -2 }] }, text);
    expect(rows).toEqual([
      { label: "Spartan-II (Base)", value: "large" },
      { label: "Mjolnir", value: "+1" },
      { label: "Shrink", value: "-2" },
    ]);
  });

  it("is empty when nothing supplies a Size", () => {
    expect(sizeTooltipRows({ base: null, contributions: [] }, text)).toEqual([]);
  });
});
