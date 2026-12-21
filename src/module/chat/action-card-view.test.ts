import { describe, expect, it } from "vitest";
import type { FinalArea, Landing } from "../execution/area-use.js";
import { type DeliveryLine, audienceSplit } from "./action-card-view.js";

const landing = (test: number) => ({ test, hit: 1, succeeded: true, area: { kind: "radii", blast: 6, kill: 2, sector: null }, damage: 20 }) as unknown as Landing;
const area = (test: number, ids: string[]): FinalArea => ({
  landing: landing(test),
  placement: { origin: { x: 0, y: 0 }, direction: 0 },
  recipients: ids.map((id) => ({ id, zone: "blast", distance: 3, amount: 20 })),
});
const line = (recipient: string | null): DeliveryLine => ({ name: "Burning", detail: `Hit · ${recipient}`, state: "applied", stateLabel: "Applied", recipient });

describe("audienceSplit", () => {
  it("leaves hidden recipients off a public card and gives the GMs only those", () => {
    const areas = [area(1, ["grunt", "sniper"]), area(2, ["grunt"])];
    const split = audienceSplit(areas, [line("grunt"), line("sniper"), line("user"), line(null)], new Set(["sniper"]));
    expect(split.areas.map((a) => a.recipients.map((r) => r.id))).toEqual([["grunt"], ["grunt"]]);
    expect(split.deliveries.map((d) => d.recipient)).toEqual(["grunt", "user", null]);
    expect(split.withheld).toEqual({ areas: [{ ...areas[0], recipients: [areas[0]!.recipients[1]] }], deliveries: [line("sniper")] });
    // The public card's JSON never mentions the hidden token.
    expect(JSON.stringify({ areas: split.areas, deliveries: split.deliveries })).not.toContain("sniper");
  });

  it("withholds nothing from an audience that may see everything", () => {
    const areas = [area(1, ["grunt", "sniper"])];
    expect(audienceSplit(areas, [line("sniper")], new Set())).toEqual({ areas, deliveries: [line("sniper")], withheld: null });
    expect(audienceSplit(null, [], new Set(["sniper"]))).toEqual({ areas: [], deliveries: [], withheld: null });
  });
});
