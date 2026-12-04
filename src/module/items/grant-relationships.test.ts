import { describe, expect, it } from "vitest";
import { hasGrantRelationships, independentItemCopy, isReciprocalGrant, ownedGrantIds } from "./grant-relationships.js";

const grant = { id: "g1", kind: "child", type: "trait", name: "Keen Eyes", img: "", system: {} };

function owned() {
  return {
    _id: "parent",
    name: "Marksman",
    type: "ability",
    system: {
      grants: [grant],
      actions: { items: { a1: { id: "a1", name: "Aimed Shot" } } },
      changes: { computed: [{ id: "c1", target: "wfr", formula: "5" }], conditional: [] },
      tags: ["marksman"],
    },
    flags: {
      "100dos": { childItemIds: ["c1"], supplementItemIds: ["s1"], grantedBy: "grandparent", _grantSlot: 2, e2eLane: 1 },
      other: { childItemIds: ["kept"] },
    },
  };
}

describe("independentItemCopy", () => {
  it("removes instantiated relationships and keeps authored data and unrelated flags", () => {
    const source = owned();
    const copy = independentItemCopy(source, "100dos");
    expect(copy.flags).toEqual({ "100dos": { e2eLane: 1 }, other: { childItemIds: ["kept"] } });
    // Authored grants, Actions, Changes and everything else are intact.
    expect(copy.system).toEqual(source.system);
    expect(copy._id).toBe("parent");
    expect(copy.name).toBe("Marksman");
    expect(hasGrantRelationships(copy, "100dos")).toBe(false);
  });

  it("never mutates its source, and shares no structure with it", () => {
    const source = owned();
    const before = JSON.parse(JSON.stringify(source)) as unknown;
    const copy = independentItemCopy(source, "100dos");
    copy.system.grants[0]!.name = "Changed";
    copy.system.tags.push("x");
    expect(source).toEqual(before);
    expect(hasGrantRelationships(source, "100dos")).toBe(true);
  });

  it("drops the system scope once nothing is left in it, and leaves Items without flags alone", () => {
    const linkOnly = { name: "Child", flags: { "100dos": { grantedBy: "p", _grantSlot: 0 } } };
    expect(independentItemCopy(linkOnly, "100dos").flags).toEqual({});
    expect(independentItemCopy({ name: "Bare" }, "100dos")).toEqual({ name: "Bare" });
    expect(hasGrantRelationships({ flags: { other: { grantedBy: "p" } } }, "100dos")).toBe(false);
  });
});

describe("ownedGrantIds", () => {
  const siblings: Record<string, { grantedBy: unknown }> = {
    mine: { grantedBy: "p" },
    theirs: { grantedBy: "original" },
    orphan: { grantedBy: undefined },
  };
  const lookup = (id: string) => siblings[id];

  it("keeps only listed Items that exist and name this parent", () => {
    expect(ownedGrantIds("p", ["mine", "theirs", "orphan", "gone", "mine"], lookup)).toEqual(["mine"]);
    expect(ownedGrantIds("p", undefined, lookup)).toEqual([]);
    // A duplicate holding the original's list owns none of it.
    expect(ownedGrantIds("copy", ["mine", "theirs"], lookup)).toEqual([]);
  });
});

describe("isReciprocalGrant", () => {
  it("requires both the child's grantedBy and the parent's list", () => {
    expect(isReciprocalGrant("c", "p", "p", { childItemIds: ["c"] })).toBe(true);
    expect(isReciprocalGrant("c", "p", "p", { supplementItemIds: ["c"] })).toBe(true);
    // A copied child still naming the original's parent, which doesn't list it.
    expect(isReciprocalGrant("copy", "p", "p", { childItemIds: ["c"] })).toBe(false);
    expect(isReciprocalGrant("c", "other", "p", { childItemIds: ["c"] })).toBe(false);
  });
});
