import { describe, expect, it } from "vitest";
import { parseXpAmount, xpOperationDialogContext } from "./xp-operation-dialog-context.js";

const format = (key: string, data?: Record<string, string>) => (data ? `${key}:${JSON.stringify(data)}` : key);

describe("xpOperationDialogContext", () => {
  it("selects the first choice, whose cost is the default", () => {
    const context = xpOperationDialogContext(
      { title: "t", subject: "s", detail: "", direction: "purchase", defaultCost: 200, choice: { label: "Training", emptyLabel: "none", options: [{ value: "infantry", label: "Infantry", cost: 200 }, { value: "melee", label: "Melee", cost: 150 }] } },
      format,
    );
    expect(context["empty"]).toBe(false);
    expect((context["choice"] as { options: { selected: boolean }[] }).options.map((o) => o.selected)).toEqual([true, false]);
    // The amount field starts at the default; no row restates it.
    expect(context["defaultCost"]).toBe(200);
    expect(context).not.toHaveProperty("defaultCostLabel");
  });

  it("is empty with nothing left to choose", () => {
    const context = xpOperationDialogContext({ title: "t", subject: "s", detail: "", direction: "purchase", defaultCost: 0, choice: { label: "Training", emptyLabel: "none", options: [] } }, format);
    expect(context["empty"]).toBe(true);
  });

  it("keeps a zero refund default (a free starting Language) as the amount", () => {
    const context = xpOperationDialogContext({ title: "t", subject: "s", detail: "", direction: "refund", defaultCost: 0 }, format);
    expect(context["defaultCost"]).toBe(0);
  });

  it("asks a name under its own label", () => {
    const context = xpOperationDialogContext({ title: "t", subject: "s", detail: "", direction: "purchase", defaultCost: 0, name: { value: "", label: "Name", nameProblem: () => null } }, format);
    expect(context).toMatchObject({ askName: true, nameLabel: "Name", choice: null, empty: false });
  });
});

describe("parseXpAmount", () => {
  it("accepts whole numbers of zero or more and nothing else", () => {
    expect(parseXpAmount(" 0 ")).toBe(0);
    expect(parseXpAmount("150")).toBe(150);
    expect(parseXpAmount("")).toBeNull();
    expect(parseXpAmount("-1")).toBeNull();
    expect(parseXpAmount("1.5")).toBeNull();
  });
});
