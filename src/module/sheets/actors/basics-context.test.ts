import { describe, expect, it } from "vitest";
import { type PcSystem } from "../../actors/pc.js";
import { CHARACTERISTIC_IDS } from "../../characteristic.js";
import { basicsContext } from "./basics-context.js";

function system(overrides: Partial<Record<string, unknown>> = {}): PcSystem {
  const characteristics = Object.fromEntries(
    CHARACTERISTIC_IDS.map((id) => [
      id,
      { available: "present", base: 30, creation: 2, advances: 0, temp: 0, advancement: 0, advancementContributions: [], advancesAtCap: false, value: 32, contributions: [], mod: { value: 3, contributions: [] } },
    ]),
  );
  return {
    characteristics,
    mythicCharacteristics: { str: null, tou: null, agi: null },
    mythicAdvances: { str: 0, tou: 0, agi: 0 },
    size: { value: "normal", contributions: [], reach: { value: 1, contributions: [] } },
    wounds: { upgrades: 0 },
    luck: { purchased: 0, burnt: 0 },
    languages: {},
    language: { value: 0, max: 4, contributions: [] },
    ...overrides,
  } as unknown as PcSystem;
}

const none = { races: [], soldierTypes: [] };

describe("basicsContext: Characteristics", () => {
  it("has a row only for present Characteristics, zero included, then the Mythic ones", () => {
    const s = system();
    s.characteristics.ldr = { ...s.characteristics.ldr, available: "absent", base: null, value: null, mod: { value: null, contributions: [] } };
    s.characteristics.agi = { ...s.characteristics.agi, base: 0, value: 0, mod: { value: 0, contributions: [] } };
    s.mythicCharacteristics.tou = { base: null, advancement: 0, advancementContributions: [], advancesAtCap: false, value: 3, contributions: [] };
    const rows = basicsContext(s, none).characteristicRows;
    expect(rows.map((row) => `${row.kind}-${row.id}`)).toEqual([...CHARACTERISTIC_IDS.filter((id) => id !== "ldr").map((id) => `ordinary-${id}`), "mythic-tou"]);
    expect(rows.find((row) => row.id === "agi")).toMatchObject({ base: 0, value: 0, mod: { value: 0 } });
    // Granted by Changes: no foundational value is invented.
    expect(rows.at(-1)).toMatchObject({ base: null, creation: null, mod: null, value: 3 });
  });

  it("totals stored Creation across all ten, an absent one's included", () => {
    const s = system();
    s.characteristics.ldr = { ...s.characteristics.ldr, available: "absent", creation: 7 };
    expect(basicsContext(s, none).creationTotal).toBe(9 * 2 + 7);
  });

  it("enables plus below five applied and minus only with a purchase", () => {
    const s = system();
    s.characteristics.str = { ...s.characteristics.str, advances: 0, advancement: 2 };
    s.characteristics.tou = { ...s.characteristics.tou, advances: 1, advancement: 5 };
    const rows = basicsContext(s, none).characteristicRows;
    expect(rows[0]!.advance).toMatchObject({ count: 2, max: 5, canPurchase: true, canRefund: false });
    expect(rows[1]!.advance).toMatchObject({ count: 5, canPurchase: false, canRefund: true });
  });

  it("gives Mythic rows two pips", () => {
    const s = system({ mythicAdvances: { str: 1, tou: 0, agi: 0 } });
    s.mythicCharacteristics.str = { base: 1, advancement: 1, advancementContributions: [], advancesAtCap: false, value: 2, contributions: [] };
    expect(basicsContext(s, none).characteristicRows.at(-1)!.advance).toMatchObject({ count: 1, max: 2, canPurchase: true, canRefund: true });
  });
});

describe("basicsContext: composition, upgrades and Languages", () => {
  it("marks the active Item of each type, and None when there is none", () => {
    const context = basicsContext(system(), {
      races: [
        { id: "a", name: "Human", img: null, active: false },
        { id: "b", name: "Sangheili", img: "x.webp", active: true },
      ],
      soldierTypes: [{ id: "c", name: "ODST", img: null, active: false }],
    });
    expect(context.races.rows.map((row) => row.selected)).toEqual([false, true]);
    expect(context.races.noneSelected).toBe(false);
    expect(context.soldierTypes.noneSelected).toBe(true);
    expect(context.races.rows[0]!.img).toBe("icons/svg/item-bag.svg");
  });

  it("caps Wound upgrades at five and Luck at seven", () => {
    const context = basicsContext(system({ wounds: { upgrades: 5 }, luck: { purchased: 3, burnt: 2 } }), none);
    expect(context.wounds).toMatchObject({ count: 5, max: 5, canPurchase: false, canRefund: true });
    expect(context.luck).toMatchObject({ count: 3, max: 7, canPurchase: true });
    expect(context.burntLuck).toBe(2);
  });

  it("lists Languages by name with the count and limit, flagging excess without removing any", () => {
    const languages = { k1: { name: "Sangheili", xpCost: 150 }, k2: { name: "English", xpCost: 0 } };
    const context = basicsContext(system({ languages, language: { value: 2, max: 1, contributions: [] } }), none);
    expect(context.languages.map((l) => l.name)).toEqual(["English", "Sangheili"]);
    expect(context.language).toMatchObject({ value: 2, max: 1, overLimit: true });
    expect(basicsContext(system({ languages, language: { value: 2, max: null, contributions: [] } }), none).language.overLimit).toBe(false);
  });
});
