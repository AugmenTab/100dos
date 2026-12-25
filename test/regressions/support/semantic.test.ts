// The Sable regression's comparison, tested on the reference export itself:
// a rebuild with fresh ids compares equal, every kind of damage is found,
// and records that would merge are refused.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { collectedState } from "./projection.js";
import {
  SemanticCollision,
  differences,
  normalize,
  normalizeExport,
  semanticIds,
  userIds,
  type Json,
  type JsonObject,
} from "./semantic.js";

const reference = JSON.parse(
  readFileSync("test/regressions/fixtures/sable-127/reference.json", "utf8"),
) as JsonObject;

type Actor = {
  items: Array<{
    _id: string;
    name: string;
    type: string;
    flags: Record<string, Record<string, unknown>>;
    ownership: Record<string, number>;
    _stats: Record<string, unknown>;
  }>;
  effects: Array<{ _id: string }>;
  system: {
    xp: {
      ledger: Array<{
        id: string;
        description: string;
        value: number;
        realTime: number;
        recordedBy: string | null;
      }>;
    };
    languages: Record<string, { name: string; xpCost: number }>;
    factionTrainings: Record<string, { name: string; xpCost: number }>;
    energyShields: { primarySourceId: string | null };
    characteristics: Record<string, { creation: number }>;
  };
  _stats: Record<string, unknown>;
};

const copy = (): Actor => structuredClone(reference) as unknown as Actor;
const json = (actor: Actor): JsonObject => actor as unknown as JsonObject;
const compare = (actor: Actor) =>
  differences(normalizeExport(reference), normalizeExport(json(actor)));
const granted = (actor: Actor, slot: number) =>
  actor.items.find(
    (i) =>
      i.flags["100dos"]?._grantSlot === slot && i.flags["100dos"]?.grantedBy,
  )!;

// What a rebuild changes: every generated id (consistently, wherever it
// is referenced), the recording user, timestamps and collection order.
function rebuilt(): Actor {
  const actor = copy();
  const generated = [
    ...actor.items.map((i) => i._id),
    ...actor.system.xp.ledger.map((e) => e.id),
    ...Object.keys(actor.system.languages),
    ...Object.keys(actor.system.factionTrainings),
  ];
  let text = JSON.stringify(actor);
  generated.forEach(
    (id, n) =>
      (text = text.split(id).join(`rebuilt${String(n).padStart(9, "0")}`)),
  );
  text = text.split("wTOluckV4kCFDD8M").join("anotherGmUser000");
  const out = JSON.parse(text) as Actor;
  out.items.reverse();
  out.effects.reverse();
  out._stats.modifiedTime = 1;
  out._stats.systemVersion = "another";
  for (const item of out.items) item._stats.createdTime = 2;
  for (const entry of out.system.xp.ledger) entry.realTime = 3;
  return out;
}

describe("normalized exports", () => {
  it("compare equal after a rebuild with fresh ids, another user, new timestamps, another system version and another Item order", () => {
    expect(compare(rebuilt())).toEqual([]);
  });

  it("find a ledger in another order, or missing an entry", () => {
    const swapped = rebuilt();
    const ledger = swapped.system.xp.ledger;
    [ledger[3], ledger[4]] = [ledger[4]!, ledger[3]!];
    expect(compare(swapped).map((d) => d.path)).toContain(
      "$.system.xp.ledger[3].description",
    );
    const short = rebuilt();
    short.system.xp.ledger.pop();
    expect(compare(short).map((d) => d.path)).toEqual([
      "$.system.xp.ledger[29]",
    ]);
  });

  it("find a granted Item under the wrong parent, or in the wrong slot", () => {
    const parent = rebuilt();
    const child = granted(parent, 0);
    child.flags["100dos"]!.grantedBy = parent.items.find(
      (i) => i.type === "soldierType",
    )!._id;
    expect(compare(parent)).toEqual([
      expect.objectContaining({
        path: `$.items.<item:${child.type}:${child.name}>.flags.100dos.grantedBy`,
        actual: "<item:soldierType:Spartan-II>",
      }),
    ]);
    const slot = rebuilt();
    const moved = granted(slot, 1);
    moved.flags["100dos"]!._grantSlot = 2;
    expect(compare(slot).map((d) => d.path)).toEqual([
      `$.items.<item:${moved.type}:${moved.name}>.flags.100dos._grantSlot`,
    ]);
  });

  it("read a Conditional without a Modifier as a reminder, and find any other Modifier", () => {
    type Row = { modifier?: number | null };
    const rows = (actor: Actor) =>
      actor.items.flatMap(
        (i) =>
          (i as unknown as { system: { changes: { conditional: Row[] } } })
            .system.changes?.conditional ?? [],
      );
    const defaulted = rebuilt();
    expect(rows(defaulted).length).toBeGreaterThan(0);
    for (const row of rows(defaulted)) row.modifier = null;
    expect(compare(defaulted)).toEqual([]);
    rows(defaulted)[0]!.modifier = 0;
    expect(compare(defaulted)).toEqual([
      expect.objectContaining({ expected: null, actual: 0 }),
    ]);
  });

  it("find a primary Energy Shield source pointing at another Item", () => {
    const actor = rebuilt();
    actor.system.energyShields.primarySourceId = actor.items.find(
      (i) => i.type === "soldierType",
    )!._id;
    expect(compare(actor)).toEqual([
      {
        path: "$.system.energyShields.primarySourceId",
        expected: "<item:armor:Compass MJOLNIR Mk VI>",
        actual: "<item:soldierType:Spartan-II>",
      },
    ]);
  });

  it("find an extra or a missing Item or Effect, and a changed value", () => {
    const extra = rebuilt();
    const model = extra.items[0]!;
    extra.items.push({
      ...structuredClone(model),
      _id: "extraItem0000001",
      name: "Extra",
    });
    expect(compare(extra).map((d) => d.path)).toEqual([
      `$.items.<item:${model.type}:Extra>`,
    ]);
    const missing = rebuilt();
    const gone = missing.items.splice(3, 1)[0]!;
    expect(compare(missing).map((d) => d.path)).toEqual([
      `$.items.<item:${gone.type}:${gone.name}>`,
    ]);
    const effect = rebuilt();
    const lost = effect.effects.pop()!;
    expect(compare(effect).map((d) => d.path)).toEqual([
      `$.effects.${lost._id}`,
    ]);
    const value = rebuilt();
    value.system.characteristics.str!.creation = 11;
    expect(compare(value).map((d) => d.path)).toEqual([
      "$.system.characteristics.str.creation",
    ]);
  });

  it("map an id that is one segment of a composite key", () => {
    const ids = new Map([["abc", "<item:armor:A>"]]);
    expect(
      normalize({ key: "armor:abc:head", other: "x:y" }, ids, new Set()),
    ).toEqual({ key: "armor:<item:armor:A>:head", other: "x:y" });
  });
});

describe("collisions are refused, never merged", () => {
  it("two Languages or two Faction Trainings of one name", () => {
    const languages = copy();
    const [first] = Object.values(languages.system.languages);
    languages.system.languages.anotherLanguage1 = { ...first! };
    expect(() => normalizeExport(json(languages))).toThrow(SemanticCollision);
    const factions = copy();
    const [faction] = Object.values(factions.system.factionTrainings);
    factions.system.factionTrainings.anotherFaction01 = { ...faction! };
    expect(() => normalizeExport(json(factions))).toThrow(SemanticCollision);
  });

  it("two Items of one type and name, or one id used twice", () => {
    const named = copy();
    named.items.push({
      ...structuredClone(named.items[1]!),
      _id: "duplicateName001",
    });
    expect(() => normalizeExport(json(named))).toThrow(/names two records/);
    const reused = copy();
    reused.items.push({ ...structuredClone(reused.items[1]!), name: "Other" });
    expect(() => normalizeExport(json(reused))).toThrow(/is used by both/);
    const ledger = copy();
    ledger.system.xp.ledger[1]!.id = ledger.system.xp.ledger[0]!.id;
    expect(() => normalizeExport(json(ledger))).toThrow(/is used by both/);
  });

  it("two Effects with one id", () => {
    const effects = copy();
    effects.effects.push(structuredClone(effects.effects[0]!));
    expect(() => normalizeExport(json(effects))).toThrow(/two documents/);
  });

  it("two keys of one object that normalize alike", () => {
    const owners = copy();
    owners.items[0]!.ownership = {
      default: 0,
      firstUser000000a: 3,
      otherUser000000b: 3,
    };
    expect(() => normalizeExport(json(owners))).toThrow(
      /both normalize to <user>/,
    );
    const ids = new Map([["abc", "<x>"]]);
    expect(() => normalize({ abc: 1, "<x>": 2 }, ids, new Set())).toThrow(
      SemanticCollision,
    );
  });

  it("an id that is also a user", () => {
    const ids = semanticIds(reference);
    const [id] = ids.keys();
    expect(() =>
      normalize({}, ids, new Set([...userIds(reference), id!])),
    ).toThrow(/both a generated id and a user/);
  });
});

describe("the collection projection", () => {
  const item = (
    id: string,
    name: string,
    extra: Record<string, Json> = {},
  ) => ({
    id,
    type: "trait",
    name,
    system: { active: true },
    grant: { grantedBy: null, childItemIds: [], supplementItemIds: [] },
    ...extra,
  });
  const collection = (
    order: "forward" | "reverse",
    childParent = "p1",
  ): JsonObject => {
    const items = [
      item("p1", "Parent", {
        grant: {
          grantedBy: null,
          childItemIds: ["c1", "c2"],
          supplementItemIds: [],
        },
      }),
      item("c1", "Child A", {
        grant: {
          grantedBy: childParent,
          childItemIds: [],
          supplementItemIds: [],
        },
      }),
      item("c2", "Child B", {
        grant: { grantedBy: "p1", childItemIds: [], supplementItemIds: [] },
      }),
    ];
    const list = order === "forward" ? items : [...items].reverse();
    return {
      itemsById: Object.fromEntries(list.map((i) => [i.id, i])),
      race: { status: "none" },
      soldierType: { status: "selected", item: items[0]! },
      templates: [],
      physical: [],
      contributing: list.map((i) => i.id),
      usable: list.map((i) => i.id),
      equipment: [],
      equippedArmor: [],
      pinned: [],
      actions: [],
      changes: {
        str: [{ id: "k1", target: "str", formula: "1", itemId: "p1" }],
        tou: [{ id: "k2", target: "tou", formula: "2", itemId: "c1" }],
      },
      conditionalNotes: {},
      energyShields: [],
      senses: [],
      selectedSense: null,
      staleSense: false,
      defenses: [],
    };
  };
  const containment = {
    graph: { items: {}, parent: {}, holder: {}, children: {}, diagnostics: {} },
    containers: {},
  };
  const project = (c: JsonObject, names: Record<string, string>) => {
    const ids = new Map(Object.entries(names));
    return normalize(collectedState(c, containment), ids, new Set());
  };
  const names = {
    p1: "<item:trait:Parent>",
    c1: "<item:trait:Child A>",
    c2: "<item:trait:Child B>",
  };
  const renamed = {
    p1: "<item:trait:Parent>",
    c1: "<item:trait:Child B>",
    c2: "<item:trait:Child A>",
  };

  it("is independent of collection order", () => {
    expect(
      differences(
        project(collection("forward"), names),
        project(collection("reverse"), names),
      ),
    ).toEqual([]);
  });

  it("finds a child granted by another parent, an Item that no longer contributes, and a Change from another Item", () => {
    const expected = project(collection("forward"), names);
    expect(
      differences(expected, project(collection("forward", "c2"), names)).map(
        (d) => d.path,
      ),
    ).toEqual(["$.items.<item:trait:Child A>.grantedBy"]);
    const inactive = collection("forward");
    inactive.contributing = ["p1", "c1"];
    expect(
      differences(expected, project(inactive, names)).map((d) => d.path),
    ).toContain("$.contributingItems[1]");
    expect(
      differences(expected, project(collection("forward"), renamed)).map(
        (d) => d.path,
      ),
    ).toContain("$.collectedChanges[1].itemId");
  });
});
