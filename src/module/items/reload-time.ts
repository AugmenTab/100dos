// How a Weapon reloads: in an authored base time (Half Actions, as a
// formula), or by Single Loading (shotguns, grenade launchers), one round
// at a time at a rate set by the loader's Agility and Warfare Range. The
// two are exclusive, so a Single Loading Weapon has no base time to hold.
export type ReloadTime =
  | { type: "time"; base: string }
  | { type: "singleLoading" };

export function reloadTimeErrors(value: unknown, path = "reloadTime"): string[] {
  if (value === null) return [];
  if (typeof value !== "object" || Array.isArray(value)) return [`${path} must be an object or null`];
  const { type, ...rest } = value as Record<string, unknown>;
  const keys = Object.keys(rest);
  if (type === "singleLoading") return keys.length === 0 ? [] : [`${path} of type singleLoading has no other properties`];
  if (type === "time") {
    return keys.length === 1 && typeof rest["base"] === "string" ? [] : [`${path} of type time has exactly a string base`];
  }
  return [`${path}.type must be "time" or "singleLoading"`];
}

// Before Single Loading, a Reload Time was just `{ base }`.
export function migrateReloadTime(value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value) || "type" in value) return value;
  const { base } = value as { base?: unknown };
  return { type: "time", base: typeof base === "string" ? base : "" };
}
