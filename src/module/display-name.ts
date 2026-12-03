// The name to show a player for an Item: its nickname when it has a
// nonempty one (Weapons and Magazines), its formal Document name otherwise.
// The formal name is never changed by a nickname.
export function displayName(item: { name?: string | null; system?: unknown }): string {
  const nickname = (item.system as { nickname?: unknown } | undefined)?.nickname;
  if (typeof nickname === "string" && nickname.trim() !== "") return nickname.trim();
  return item.name ?? "";
}
