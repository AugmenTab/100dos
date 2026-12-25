import { describe, expect, it, vi } from "vitest";

vi.stubGlobal("foundry", { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (base: unknown) => base } } });
const { STATUS_IDS } = await import("../../status.js");
const { canAddStatus, statusRows } = await import("./status-set-dialog.js");

describe("statusRows", () => {
  it("offers each row its own Status and every one no other row has", () => {
    const [first, blank] = statusRows(["blinded", ""], (id) => id.toUpperCase());
    expect(first!.options.find((o) => o.selected)).toEqual({ value: "blinded", label: "BLINDED", selected: true });
    expect(first!.options).toHaveLength(STATUS_IDS.length);
    expect(blank!.options.map((o) => o.value)).toEqual(STATUS_IDS.filter((id) => id !== "blinded"));
    expect(blank!.options.some((o) => o.selected)).toBe(false);
  });

  it("allows one unfinished row at a time, until every Status is taken", () => {
    expect(canAddStatus([])).toBe(true);
    expect(canAddStatus(["blinded"])).toBe(true);
    expect(canAddStatus(["blinded", ""])).toBe(false);
    expect(canAddStatus([...STATUS_IDS])).toBe(false);
  });
});
