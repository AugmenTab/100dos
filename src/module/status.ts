// The sheet-facing status palette. Replaces Foundry's default
// CONFIG.statusEffects rather than appending to it — core's ~34 defaults
// include categories deliberately excluded here (fly, hover, burrow among
// them), so leaving them in place would leak those statuses onto the Token
// HUD, which reads this registry. Confirmed against PF1e's own Buffs tab,
// which does the same wholesale replacement. Dead alone is kept (see
// registerStatusEffects).
export type StatusId =
  | "asleep"
  | "blinded"
  | "bleedingOut"
  | "choking"
  | "concussed"
  | "deafened"
  | "disorientated"
  | "ensnared"
  | "flinch"
  | "gasping"
  | "helpless"
  | "invisible"
  | "lost"
  | "pinned"
  | "shellshock"
  | "slowed"
  | "stunned"
  | "tinnitus"
  | "unconscious"
  | "visionLoss"
  | "weakened"
  | "whiplash"
  | "winded";

// Display order for the sheet palette. Deliberately not alphabetical.
export const STATUS_IDS: StatusId[] = [
  "asleep",
  "blinded",
  "bleedingOut",
  "choking",
  "concussed",
  "deafened",
  "disorientated",
  "ensnared",
  "flinch",
  "gasping",
  "helpless",
  "invisible",
  "lost",
  "pinned",
  "shellshock",
  "slowed",
  "stunned",
  "tinnitus",
  "unconscious",
  "visionLoss",
  "weakened",
  "whiplash",
  "winded",
];

export function isStatusId(value: unknown): value is StatusId {
  return typeof value === "string" && (STATUS_IDS as readonly string[]).includes(value);
}

// The three Statuses whose manual contribution is the Actor's own Medical
// control (medical.ts), not a native effect of their own: the control's
// state says whether the character is bleeding out, unconscious (or
// comatose) or choking.
export const CONTROL_STATUSES = {
  bleedingOut: "bleedout",
  unconscious: "consciousness",
  choking: "respiration",
} as const satisfies Partial<Record<StatusId, string>>;

export type ControlStatusId = keyof typeof CONTROL_STATUSES;

export function isControlStatus(id: string): id is ControlStatusId {
  return Object.hasOwn(CONTROL_STATUSES, id);
}

// TODO: wireframe-only placeholders drawn from Foundry's bundled generic
// icon set — approximate stand-ins for statuses with no direct core
// equivalent. Bespoke status artwork will eventually replace these.
export const STATUS_ICONS: Record<StatusId, string> = {
  asleep: "icons/svg/sleep.svg",
  blinded: "icons/svg/blind.svg",
  bleedingOut: "icons/svg/blood.svg",
  choking: "icons/svg/hazard.svg",
  concussed: "icons/svg/daze.svg",
  deafened: "icons/svg/deaf.svg",
  disorientated: "icons/svg/eye.svg",
  ensnared: "icons/svg/net.svg",
  flinch: "icons/svg/combat.svg",
  gasping: "icons/svg/aura.svg",
  helpless: "icons/svg/falling.svg",
  invisible: "icons/svg/invisible.svg",
  lost: "icons/svg/direction.svg",
  pinned: "icons/svg/padlock.svg",
  shellshock: "icons/svg/explosion.svg",
  slowed: "icons/svg/walk.svg",
  stunned: "icons/svg/lightning.svg",
  tinnitus: "icons/svg/sound-off.svg",
  unconscious: "icons/svg/unconscious.svg",
  visionLoss: "icons/svg/light-off.svg",
  weakened: "icons/svg/down.svg",
  whiplash: "icons/svg/thrust.svg",
  winded: "icons/svg/degen.svg",
};

// Core's own Dead entry is kept, first as in core: Dead is the native
// Status the token HUD and the Combat Tracker set (CONFIG.specialStatusEffects
// .DEFEATED; death.ts), and Medical reads it. It isn't one of ours, so the
// sheet palette (STATUS_IDS) doesn't list it.
export function registerStatusEffects(): void {
  const dead = CONFIG.statusEffects.find((status) => status.id === CONFIG.specialStatusEffects.DEFEATED);
  CONFIG.statusEffects = [
    ...(dead ? [dead] : []),
    ...STATUS_IDS.map((id) => ({
      id,
      name: `DOS100.status.${id}`,
      img: STATUS_ICONS[id],
    })),
  ];
}
