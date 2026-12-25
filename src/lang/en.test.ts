import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// JSON keeps the last of two equal keys and says nothing: a second
// "halfStrength" once renamed Carry Weight's own line.
describe("the English strings", () => {
  it("name every key once", () => {
    const raw = readFileSync("src/lang/en.json", "utf8");
    const count = (value: unknown): number => (value && typeof value === "object" ? Object.entries(value).reduce((sum, [, child]) => sum + 1 + count(child), 0) : 0);
    const written = raw.match(/^\s*"(?:[^"\\]|\\.)+"\s*:/gm) ?? [];
    expect(written.length).toBe(count(JSON.parse(raw)));
  });
});
