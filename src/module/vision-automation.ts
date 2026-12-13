// ── Vision automation policy ────────────────────────────────────────────
//
// Whether a token's prepared sight and detection follow its Actor's
// effective Senses (sense-canvas.ts), or stay the token's own Foundry
// configuration. Three levels decide it:
//
//   1. World setting (tokenVisionAutomation): off disables it everywhere.
//   2. Otherwise a token's own override decides for that token: "system"
//      enables it, "custom" keeps the token's ordinary configuration.
//   3. A token that inherits ("inherit", the default) follows its Actor's
//      setting (system.automation.tokenVision).
//
// Only the canvas is affected. The Actor keeps its Senses, sensory mode,
// Sense Changes, Conditional Notes and mechanically relevant ranges.

export const VISION_SETTING = "tokenVisionAutomation";

// The token flag key, under the system's flag scope.
export const VISION_FLAG = "visionAutomation";

export const TOKEN_VISION_OVERRIDES = ["inherit", "system", "custom"] as const;
export type TokenVisionOverride = (typeof TOKEN_VISION_OVERRIDES)[number];

// A stored flag value as an override; anything unknown inherits.
export function tokenVisionOverride(value: unknown): TokenVisionOverride {
  return (TOKEN_VISION_OVERRIDES as readonly unknown[]).includes(value) ? (value as TokenVisionOverride) : "inherit";
}

export function systemManagedVision(world: boolean, actor: boolean, token: TokenVisionOverride): boolean {
  if (!world) return false;
  if (token === "system") return true;
  if (token === "custom") return false;
  return actor;
}

export type ActorAutomation = { tokenVision: boolean };

// The Actor's automation preferences. Future preferences (Effect
// expiration, ammunition consumption, …) join this schema alongside their
// execution systems.
export function actorAutomationField(): foundry.data.fields.SchemaField {
  const { BooleanField, SchemaField } = foundry.data.fields;
  return new SchemaField({
    tokenVision: new BooleanField({ required: true, initial: true }),
  });
}
