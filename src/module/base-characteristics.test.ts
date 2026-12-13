import { beforeAll, describe, expect, it } from "vitest";
import { type PresenceInput, baseCharacteristicsField, hasCharacteristic, parseBaseCharacteristics, parsePresenceInput } from "./base-characteristics.js";
import { CHARACTERISTIC_IDS, type CharacteristicId } from "./characteristic.js";
import { FakeSchemaField, fake, installFakeFoundryFields } from "../test-support/fake-fields.js";

beforeAll(installFakeFoundryFields);

const present = (value: string): PresenceInput => ({ present: true, value });
const absent: PresenceInput = { present: false, value: "" };

function rawInputs(values: Partial<Record<CharacteristicId, PresenceInput>> = {}): Record<CharacteristicId, PresenceInput> {
  return { ...(Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, present("30")])) as Record<CharacteristicId, PresenceInput>), ...values };
}

describe("baseCharacteristicsField", () => {
  it("explicitly represents all ten Characteristics", () => {
    const field = fake<FakeSchemaField>(baseCharacteristicsField());
    expect(Object.keys(field.fields)).toEqual(CHARACTERISTIC_IDS);
  });

  it("each value is a required whole number that may be null (absent)", () => {
    const field = fake<FakeSchemaField>(baseCharacteristicsField());
    for (const id of CHARACTERISTIC_IDS) {
      expect(field.fields[id]!.options).toEqual({ required: true, nullable: true, initial: null, integer: true, min: 0 });
    }
  });

  it("the structure as a whole starts null rather than ten zeros or ten absences", () => {
    const field = fake<FakeSchemaField>(baseCharacteristicsField());
    expect(field.options).toEqual({ required: true, nullable: true, initial: null });
  });
});

describe("parsePresenceInput", () => {
  it("reads absence, zero and a value distinctly, and rejects a blank present row", () => {
    expect(parsePresenceInput(absent)).toBeNull();
    expect(parsePresenceInput({ present: false, value: "40" })).toBeNull();
    expect(parsePresenceInput(undefined)).toBeNull();
    expect(parsePresenceInput(present("0"))).toBe(0);
    expect(parsePresenceInput(present(" 45 "))).toBe(45);
    expect(parsePresenceInput(present(""))).toBeUndefined();
    expect(parsePresenceInput(present("-1"))).toBeUndefined();
    expect(parsePresenceInput(present("2.5"))).toBeUndefined();
  });
});

describe("parseBaseCharacteristics", () => {
  it("parses a complete lineup", () => {
    const result = parseBaseCharacteristics(rawInputs({ str: present("45"), ldr: present("0") }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.str).toBe(45);
      expect(result.value.ldr).toBe(0);
      expect(Object.keys(result.value)).toEqual(CHARACTERISTIC_IDS);
    }
  });

  it("keeps an explicit zero as zero and an absence as null", () => {
    const result = parseBaseCharacteristics(rawInputs({ agi: present("0"), ldr: absent }));
    expect(result.ok && result.value.agi).toBe(0);
    expect(result.ok && result.value.ldr).toBeNull();
  });

  it("rejects a blank present input instead of treating it as zero", () => {
    const result = parseBaseCharacteristics(rawInputs({ int: present(""), per: present("  ") }));
    expect(result).toMatchObject({ ok: false, errors: ["int", "per"] });
  });

  it("reads a missing row as absent", () => {
    const raw: Partial<Record<CharacteristicId, PresenceInput>> = rawInputs();
    delete raw.cha;
    const result = parseBaseCharacteristics(raw);
    expect(result.ok && result.value.cha).toBeNull();
  });

  it("rejects negative, fractional, and non-numeric values", () => {
    const result = parseBaseCharacteristics(rawInputs({ str: present("-1"), tou: present("2.5"), agi: present("abc") }));
    expect(result).toMatchObject({ ok: false, errors: ["str", "tou", "agi"] });
  });

  it("allows a complete lineup with every Characteristic absent (distinct from no lineup)", () => {
    const result = parseBaseCharacteristics(Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, absent])));
    expect(result.ok && Object.values(result.value).every((v) => v === null)).toBe(true);
  });
});

describe("hasCharacteristic", () => {
  it("counts zero but not null", () => {
    const lineup = { ...(Object.fromEntries(CHARACTERISTIC_IDS.map((id) => [id, 30])) as Record<CharacteristicId, number | null>), agi: 0, ldr: null };
    expect(hasCharacteristic(lineup, "agi")).toBe(true);
    expect(hasCharacteristic(lineup, "ldr")).toBe(false);
  });
});
