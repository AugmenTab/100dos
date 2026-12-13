import { describe, expect, it } from "vitest";
import { systemManagedVision, tokenVisionOverride } from "./vision-automation.js";

describe("systemManagedVision", () => {
  it("is disabled everywhere by the world setting, whatever the Actor or token says", () => {
    expect(systemManagedVision(false, true, "inherit")).toBe(false);
    expect(systemManagedVision(false, true, "system")).toBe(false);
  });

  it("lets a token's explicit override decide, even against its Actor", () => {
    expect(systemManagedVision(true, false, "system")).toBe(true);
    expect(systemManagedVision(true, true, "custom")).toBe(false);
  });

  it("follows the Actor for an inheriting token", () => {
    expect(systemManagedVision(true, true, "inherit")).toBe(true);
    expect(systemManagedVision(true, false, "inherit")).toBe(false);
  });
});

describe("tokenVisionOverride", () => {
  it("reads unknown or missing flags as inheriting", () => {
    expect(tokenVisionOverride(undefined)).toBe("inherit");
    expect(tokenVisionOverride("sometimes")).toBe("inherit");
    expect(tokenVisionOverride("custom")).toBe("custom");
  });
});
