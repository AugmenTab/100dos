// The authored vocabulary of a Container: its two independent, advisory
// capacities and how its contents' Weight reaches whoever carries it.
// Pure, so the sheet context, the browser tier and the unit tests use it
// without Foundry.

// Two independent limits, each optional. `null` is "no limit defined";
// 0 is a defined limit of nothing, which is a different thing. Neither is
// inferred from the other, and both are advisory: exceeding one is shown,
// never refused.
export type ContainerCapacity = {
  weight: number | null;
  carryingUnits: number | null;
};

export const DEFAULT_CONTAINER_CAPACITY: ContainerCapacity = { weight: null, carryingUnits: null };

export type ReductionCondition = "equipped" | "always";

// How the contents' Weight reaches the outside:
// - normal: the Container weighs itself plus its contents.
// - flat / percent: as normal, but the contents' Felt Weight is reduced
//   (by an amount, or a percentage) when the condition holds. Actual
//   Weight is never reduced, nor is the Container's own Felt Weight.
// - fixed: the Container weighs only itself, whatever it holds (a Bag of
//   Holding). Its contents still count against its own capacity, and
//   keep their Price.
export type ContainerWeightBehavior =
  | { type: "normal" }
  | { type: "flat"; value: number; when: ReductionCondition }
  | { type: "percent"; value: number; when: ReductionCondition }
  | { type: "fixed" };

export type ContainerWeightBehaviorType = ContainerWeightBehavior["type"];

export type ReductionBehavior = Extract<ContainerWeightBehavior, { type: "flat" | "percent" }>;

export const DEFAULT_WEIGHT_BEHAVIOR: ContainerWeightBehavior = { type: "normal" };

export const CONTAINER_WEIGHT_BEHAVIORS: Record<ContainerWeightBehaviorType, { labelKey: string; hintKey: string }> = {
  normal: { labelKey: "DOS100.container.behavior.normal", hintKey: "DOS100.container.behavior.normalHint" },
  flat: { labelKey: "DOS100.container.behavior.flat", hintKey: "DOS100.container.behavior.flatHint" },
  percent: { labelKey: "DOS100.container.behavior.percent", hintKey: "DOS100.container.behavior.percentHint" },
  fixed: { labelKey: "DOS100.container.behavior.fixed", hintKey: "DOS100.container.behavior.fixedHint" },
};

export const REDUCTION_CONDITIONS: Record<ReductionCondition, { labelKey: string; icon: string }> = {
  equipped: { labelKey: "DOS100.container.behavior.when.equipped", icon: "fa-user-check" },
  always: { labelKey: "DOS100.container.behavior.when.always", icon: "fa-infinity" },
};

// The reduction a newly chosen Flat or Percent behavior starts with: a
// real reduction, so choosing one visibly differs from Normal (a reduction
// of 0 stays authorable, and stays distinct from Normal).
export const INITIAL_REDUCTION: Record<ReductionBehavior["type"], number> = { flat: 5, percent: 50 };

export function isContainerWeightBehaviorType(value: unknown): value is ContainerWeightBehaviorType {
  return typeof value === "string" && Object.hasOwn(CONTAINER_WEIGHT_BEHAVIORS, value);
}

export function isReductionBehavior(behavior: ContainerWeightBehavior): behavior is ReductionBehavior {
  return behavior.type === "flat" || behavior.type === "percent";
}

// A valid instance of the chosen variant, replacing the previous one
// whole: nothing that only applied to the old variant is kept. A newly
// chosen reduction applies when equipped. Choosing the variant already in
// place keeps it as it is.
export function replaceWeightBehavior(current: ContainerWeightBehavior, type: ContainerWeightBehaviorType): ContainerWeightBehavior {
  if (current.type === type) return current;
  switch (type) {
    case "flat":
    case "percent":
      return { type, value: INITIAL_REDUCTION[type], when: "equipped" };
    case "normal":
    case "fixed":
      return { type };
  }
}

export function weightBehaviorErrors(value: unknown, path = "weightBehavior"): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [`${path} must be an object`];
  const { type, ...fields } = value as Record<string, unknown>;
  const keys = Object.keys(fields).sort().join(",");
  switch (type) {
    case "normal":
    case "fixed":
      return keys === "" ? [] : [`${path} for ${type} has no other fields`];
    case "flat":
    case "percent": {
      const errors = keys === "value,when" ? [] : [`${path} for ${type} must have exactly: value, when`];
      const reduction = fields["value"];
      const max = type === "percent" ? 100 : Infinity;
      if (typeof reduction !== "number" || !Number.isFinite(reduction) || reduction < 0 || reduction > max) {
        errors.push(type === "percent" ? `${path}.value must be a number from 0 through 100` : `${path}.value must be a nonnegative number`);
      }
      if (fields["when"] !== "equipped" && fields["when"] !== "always") errors.push(`${path}.when must be "equipped" or "always"`);
      return errors;
    }
    default:
      return [`${path}.type must be "normal", "flat", "percent" or "fixed"`];
  }
}

// Whether a reduction behavior applies now: always, or only while the
// Container is (effectively) equipped.
export function reductionApplies(behavior: ContainerWeightBehavior, equipped: boolean): boolean {
  return isReductionBehavior(behavior) && (behavior.when === "always" || equipped);
}

// The Felt Weight a reduction removes from the contents, never more than
// they have: contents never contribute negative Felt Weight.
export function feltReduction(behavior: ContainerWeightBehavior, contentsFelt: number, equipped: boolean): number {
  if (!reductionApplies(behavior, equipped)) return 0;
  const felt = Math.max(0, contentsFelt);
  const reduction = behavior.type === "flat" ? behavior.value : behavior.type === "percent" ? felt * (behavior.value / 100) : 0;
  return Math.min(felt, Math.max(0, reduction));
}
