import { describe, expect, it } from "vitest";
import {
  ITEM_FALLBACK_IMG,
  RECORD_FALLBACK_IMG,
  isRecordKind,
  itemCardFlag,
  itemCardSourceFromItem,
  itemCardSourceFromRecord,
} from "./item-card-source.js";

const FAST_FOOT = {
  id: "fastFoot0000001",
  uuid: "Actor.sable0000000001.Item.fastFoot0000001",
  type: "ability",
  name: "Fast Foot",
  img: "icons/svg/item-bag.svg",
  system: {
    description:
      "<p>The character rolls twice when figuring the Initiative Test.</p>",
    active: false,
  },
};

describe("itemCardSourceFromItem", () => {
  it("takes the Item's name, type label key, image and description, with its provenance", () => {
    expect(itemCardSourceFromItem(FAST_FOOT)).toEqual({
      name: "Fast Foot",
      typeLabelKey: "TYPES.Item.ability",
      img: "icons/svg/item-bag.svg",
      description:
        "<p>The character rolls twice when figuring the Initiative Test.</p>",
      provenance: {
        kind: "item",
        itemId: "fastFoot0000001",
        uuid: FAST_FOOT.uuid,
        type: "ability",
      },
    });
  });

  it("is the same shape for every type, whatever the Item's state", () => {
    for (const type of [
      "trait",
      "race",
      "soldierType",
      "weapon",
      "armor",
      "effect",
      "container",
    ]) {
      const source = itemCardSourceFromItem({
        ...FAST_FOOT,
        type,
        system: {
          description: "<p>x</p>",
          equipped: false,
          carried: false,
          containerId: "box",
        },
      });
      expect(source.typeLabelKey).toBe(`TYPES.Item.${type}`);
      expect(source.description).toBe("<p>x</p>");
    }
  });

  it("falls back to Foundry's Item icon, an empty name and an empty description", () => {
    const source = itemCardSourceFromItem({
      ...FAST_FOOT,
      name: null,
      img: "",
      system: {},
    });
    expect(source.img).toBe(ITEM_FALLBACK_IMG);
    expect(source.name).toBe("");
    expect(source.description).toBe("");
  });
});

describe("itemCardSourceFromRecord", () => {
  const skills = {
    pilotGround: {
      name: "Pilot (Ground)",
      description: "<p>Operating ground vehicles.</p>",
      training: "plus10",
    },
    // A record made by hand on the sheet: no Item ever existed.
    manual: { name: "Manual Skill", description: "" },
  };

  it("reads the Actor's own record by identifier, with the book icon", () => {
    expect(itemCardSourceFromRecord("skill", "pilotGround", skills)).toEqual({
      name: "Pilot (Ground)",
      typeLabelKey: "TYPES.Item.skill",
      img: RECORD_FALLBACK_IMG,
      description: "<p>Operating ground vehicles.</p>",
      provenance: { kind: "skill", identifier: "pilotGround" },
    });
    expect(
      itemCardSourceFromRecord("education", "manual", skills)?.typeLabelKey,
    ).toBe("TYPES.Item.education");
  });

  it("is null for an identifier the Actor has no record of, inherited properties included", () => {
    expect(itemCardSourceFromRecord("skill", "missing", skills)).toBeNull();
    expect(itemCardSourceFromRecord("skill", "toString", skills)).toBeNull();
  });
});

describe("isRecordKind", () => {
  it("accepts Skills and Educations only", () => {
    expect(isRecordKind("skill")).toBe(true);
    expect(isRecordKind("education")).toBe(true);
    expect(isRecordKind("language")).toBe(false);
    expect(isRecordKind(undefined)).toBe(false);
  });
});

describe("itemCardFlag", () => {
  it("keeps the snapshot's identity and provenance, without the description", () => {
    const source = itemCardSourceFromItem(FAST_FOOT);
    expect(itemCardFlag(source, "Ability", "Actor.sable0000000001")).toEqual({
      version: 1,
      name: "Fast Foot",
      type: "Ability",
      img: "icons/svg/item-bag.svg",
      actorUuid: "Actor.sable0000000001",
      source: source.provenance,
    });
  });
});
