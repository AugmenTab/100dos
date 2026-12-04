import { type ArmorRating, armorRatingField, universalArmorRating } from "../armor-rating.js";
import { type BodyLocation, type BodyLocationType, bodyLocationFields, orderedBodyLocations } from "../body-location.js";

// One physical region of an Armor Item: what part of a body it is shaped
// for, how well it protects, and how much it can mount (its Permutation
// Hardpoints). It describes the Armor, not its wearer: matching regions to
// a wearer's actual Body Locations is Actor derivation's job.
export type ArmorProtection = {
  location: BodyLocation;
  rating: ArmorRating;
  permutationHardpoints: number;
};

// Keyed by a stable region id, like BodyLocations: the key, not the label
// or position, is the region's identity. Empty is a valid authoring state
// and confers no protection.
export type ArmorProtections = Record<string, ArmorProtection>;

// Mythic 7.0's standard humanoid capacities per region. Offered only as an
// authoring suggestion; the authored value is authoritative.
export const STANDARD_PERMUTATION_HARDPOINTS: Partial<Record<BodyLocationType, number>> = {
  head: 3,
  torso: 6,
  arm: 2,
  leg: 3,
};

export function suggestedPermutationHardpoints(type: BodyLocationType): number | null {
  return STANDARD_PERMUTATION_HARDPOINTS[type] ?? null;
}

// Derived, never persisted: the sum of every region's capacity. Future
// installation still needs the regional figures.
export function totalPermutationHardpoints(protections: ArmorProtections): number {
  return Object.values(protections).reduce((sum, protection) => sum + protection.permutationHardpoints, 0);
}

export function defaultArmorProtection(): ArmorProtection {
  return {
    location: { type: "head", label: "", placement: "none", order: 0 },
    rating: { piercing: 0, slashing: 0, bludgeoning: 0 },
    permutationHardpoints: 0,
  };
}

export type OrderedArmorProtection = ArmorProtection & { key: string; universal: number };

// Every region with its key and derived Universal rating, in the shared
// Body Location display order (category, then order, then placement).
export function orderedArmorProtections(protections: ArmorProtections): OrderedArmorProtection[] {
  const byLocation = Object.fromEntries(
    Object.entries(protections).map(([key, protection]) => [key, { ...protection.location, protection }]),
  );
  return orderedBodyLocations(byLocation).map(({ key, protection }) => ({
    ...protection,
    key,
    universal: universalArmorRating(protection.rating),
  }));
}

// A copy of one region under a new key: every authored property is kept,
// and the label is marked as a copy so the two rows can be told apart.
export function duplicateArmorProtection(protection: ArmorProtection, copyLabel: (label: string) => string): ArmorProtection {
  return {
    location: { ...protection.location, label: copyLabel(protection.location.label) },
    rating: { ...protection.rating },
    permutationHardpoints: protection.permutationHardpoints,
  };
}

// The ordinary six-region humanoid suit, with the standard capacities and
// zero ratings, for the Protection tab's shortcut. Labels are localized by
// the caller.
export function standardHumanoidProtections(label: (key: string) => string): ArmorProtection[] {
  const region = (type: BodyLocationType, placement: BodyLocation["placement"], labelKey: string): ArmorProtection => ({
    location: { type, label: label(labelKey), placement, order: 0 },
    rating: { piercing: 0, slashing: 0, bludgeoning: 0 },
    permutationHardpoints: STANDARD_PERMUTATION_HARDPOINTS[type] ?? 0,
  });
  return [
    region("head", "none", "DOS100.armor.protection.humanoid.head"),
    region("torso", "none", "DOS100.armor.protection.humanoid.torso"),
    region("arm", "left", "DOS100.armor.protection.humanoid.leftArm"),
    region("arm", "right", "DOS100.armor.protection.humanoid.rightArm"),
    region("leg", "left", "DOS100.armor.protection.humanoid.leftLeg"),
    region("leg", "right", "DOS100.armor.protection.humanoid.rightLeg"),
  ];
}

function armorProtectionField(): foundry.data.fields.SchemaField {
  const { NumberField, SchemaField } = foundry.data.fields;
  return new SchemaField({
    location: new SchemaField(bodyLocationFields()),
    rating: armorRatingField(),
    permutationHardpoints: new NumberField({ required: true, nullable: false, initial: 0, integer: true, min: 0 }),
  });
}

export function armorProtectionsField(): foundry.data.fields.TypedObjectField {
  const { TypedObjectField } = foundry.data.fields;
  return new TypedObjectField(armorProtectionField(), { required: true, initial: {} });
}
