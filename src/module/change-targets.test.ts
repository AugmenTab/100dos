import { describe, expect, it } from "vitest";
import { buildChangeTargetCategories, isChangeTarget, resolveTargetLabel } from "./change-targets.js";
import {
  buildConditionalNoteTargetCategories,
  isConditionalNoteTarget,
  resolveConditionalNoteTargetLabel,
} from "./conditional-note-targets.js";
import { parseSkillCharacteristicTarget } from "./skill-targets.js";

const localize = (key: string): string => key;

describe("buildChangeTargetCategories damage targets", () => {
  const categories = buildChangeTargetCategories(localize);
  const damage = categories.find(c => c.id === "damage");

  it("includes specialDamage in the damage category", () => {
    expect(damage?.targets.some(t => t.target === "specialDamage")).toBe(true);
  });

  it("includes inboundSpecialDamage in the damage category", () => {
    expect(damage?.targets.some(t => t.target === "inboundSpecialDamage")).toBe(true);
  });

  it("uses camelCase machine names for special damage targets", () => {
    const targets = damage?.targets.map(t => t.target) ?? [];
    expect(targets).toContain("specialDamage");
    expect(targets).toContain("inboundSpecialDamage");
  });
});

describe("narrow Skill scopes in the Change and Conditional Note vocabularies", () => {
  const names: Record<string, string> = {
    "DOS100.characteristic.per.full": "Perception",
    "DOS100.characteristic.int.full": "Intellect",
  };
  const localizeNames = (key: string): string => names[key] ?? key;
  const actor = {
    system: {
      skills: {
        investigation: { name: "Investigation", characteristics: ["int", "per", "int"] },
        awareness: { name: "Awareness", characteristics: ["per"] },
      },
    },
  };

  it("offers every type and type with Characteristic under Skill Types, in both pickers", () => {
    for (const categories of [buildChangeTargetCategories(localize), buildConditionalNoteTargetCategories(localize)]) {
      const types = categories.find((c) => c.id === "skillTypes")!.targets.map((t) => t.target);
      expect(types.slice(0, 3)).toEqual(["socialSkills", "movementSkills", "fieldcraftSkills"]);
      expect(types).toContain("ldrSocialSkills");
      expect(types).toHaveLength(3 + 30);
    }
  });

  it("offers each owned Skill with each Characteristic it allows, once, after the Skill", () => {
    for (const categories of [buildChangeTargetCategories(localizeNames, actor), buildConditionalNoteTargetCategories(localizeNames, actor)]) {
      const skills = categories.find((c) => c.id === "skills")!.targets.filter((t) => t.target.startsWith("skill"));
      expect(skills).toEqual([
        { target: "skill:awareness", label: "Awareness" },
        { target: "skillCharacteristic:awareness.per", label: "Awareness (Perception)" },
        { target: "skill:investigation", label: "Investigation" },
        { target: "skillCharacteristic:investigation.int", label: "Investigation (Intellect)" },
        { target: "skillCharacteristic:investigation.per", label: "Investigation (Perception)" },
      ]);
    }
    expect(resolveTargetLabel("skillCharacteristic:investigation.per", localizeNames, actor)).toBe("Investigation (Perception)");
    expect(resolveConditionalNoteTargetLabel("skillCharacteristic:investigation.per", localizeNames, actor)).toBe("Investigation (Perception)");
    expect(resolveTargetLabel("skillCharacteristic:gone.per", localizeNames, actor)).toBe("skillCharacteristic:gone.per");
  });

  it("accepts well-formed targets only", () => {
    for (const valid of ["socialSkills", "ldrSocialSkills", "skillCharacteristic:investigation.per"]) {
      expect(isChangeTarget(valid)).toBe(true);
      expect(isConditionalNoteTarget(valid)).toBe(true);
    }
    for (const invalid of ["skillCharacteristic:", "skillCharacteristic:investigation", "skillCharacteristic:investigation.xyz", "skillCharacteristic:.per", "ldrSkillsSocial"]) {
      expect(isChangeTarget(invalid)).toBe(false);
      expect(isConditionalNoteTarget(invalid)).toBe(false);
    }
    expect(parseSkillCharacteristicTarget("skillCharacteristic:investigation.per")).toEqual({ identifier: "investigation", characteristic: "per" });
  });
});
