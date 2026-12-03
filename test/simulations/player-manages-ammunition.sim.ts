// Journey: a player gears up a rifle and manages its ammunition between
// fights — load a mixed pattern, install, swap to a second loaded Magazine,
// replenish and unload the first — through the Ammunition Workbench. Firing
// doesn't exist yet, so the rounds a fight would spend are spent through
// the API, in a beat that says so.
import { type Locator } from "@playwright/test";
import { ItemSheetView, PcSheetView } from "./support/sheets.js";
import { expect, test } from "./support/table.js";

type Item = { name: string; type: string; system: Record<string, unknown> };
type Storage = { sequence: { ammunitionId: string; quantity: number }[]; ammunition: Record<string, { name: string }>; pattern: { position: number } | null };

test("a player loads, swaps and replenishes Magazines between fights", async ({ table }) => {
  const hero = table.name("Kara Voss");
  const rifle = table.name("MA5 Rifle");
  const boxA = table.name("Box A");
  const boxB = table.name("Box B");
  const fmj = table.name("FMJ");
  const tracer = table.name("Tracer");
  const physical = { carried: true, equipped: false };
  const round = (name: string, abbreviation: string, quantity: number) => ({
    name,
    type: "ammunition",
    system: { ...physical, caliber: "7.62x51mm", abbreviation, quantity, weight: { actual: { base: 0.02 }, felt: { base: 0.02 } }, price: { base: 1 } },
  });
  const magazine = (name: string) => ({ name, type: "magazine", system: { ...physical, family: "MA5", caliber: "7.62 × 51", capacity: 6 } });

  await table.given("the GM's armory: a rifle, two Magazines, and two kinds of rounds", [
    { name: rifle, type: "weapon", system: { ...physical, ammunition: { type: "detachable", families: ["MA5"], caliber: "7.62x51mm", magazineId: null } } },
    magazine(boxA),
    magazine(boxB),
    round(fmj, "F", 30),
    round(tracer, "T", 10),
  ]);
  await table.givenCharacter("a character with nothing in their pack", { name: hero, items: [] });

  const owned = async (name: string): Promise<Item> => {
    const item = (await table.actor(hero)).items.find((i) => i.name === name);
    if (!item) throw new Error(`${hero} doesn't own ${name}.`);
    return item;
  };
  const loadedOf = async (name: string): Promise<string[]> => {
    const storage = (await owned(name)).system["storage"] as Storage;
    return storage.sequence.flatMap((run) => Array<string>(run.quantity).fill(storage.ammunition[run.ammunitionId]!.name === fmj ? "F" : "T"));
  };
  const loose = async (name: string): Promise<number | undefined> =>
    (await table.actor(hero)).items.find((i) => i.name === name)?.system["quantity"] as number | undefined;
  // The name of the Magazine the rifle's link points at, read from storage.
  const installed = async (): Promise<string | null> =>
    table.page.evaluate(({ hero, rifle }) => {
      const actor = game.actors.getName(hero)!;
      const id = (actor.items.getName(rifle)!.system["ammunition"] as { magazineId: string | null }).magazineId;
      return id ? (actor.items.get(id)?.name ?? null) : null;
    }, { hero, rifle });

  let pc!: PcSheetView;
  let inventory!: Locator;
  const workbench = table.page.locator(".ammunition-workbench");

  // A Magazine's Workbench opens from its Inventory row; the rifle's from
  // its own sheet (until the Combat tab gives Weapons a quicker way).
  const openWorkbench = async (name: string): Promise<void> => {
    if (name === rifle) {
      await inventory.getByRole("button", { name: `Edit ${rifle}`, exact: true }).click();
      const sheet = new ItemSheetView(table, await table.ownedItemSheet(hero, rifle));
      const details = await sheet.tab("details");
      await details.getByRole("button", { name: "Ammunition Workbench", exact: true }).click();
      await table.close(sheet.root);
    } else {
      await inventory.getByRole("button", { name: `Ammunition Workbench: ${name}` }).click();
    }
    await expect(workbench).toHaveCount(1);
  };
  const closeWorkbench = async (): Promise<void> => table.close(workbench);
  const refill = async (rounds: number): Promise<void> => {
    await workbench.getByRole("button", { name: "Refill", exact: true }).click();
    const confirm = table.page.locator("dialog.application").filter({ hasText: `${rounds} rounds will be loaded.` });
    await confirm.locator('[data-action="yes"]').click();
    await expect(confirm).toHaveCount(0);
  };

  await table.beat("open the character from the Actors directory", async () => {
    pc = new PcSheetView(table, await table.open("actors", hero));
    inventory = await pc.tab("inventory");
  });

  await table.beat("pick up the rifle, both Magazines and both kinds of rounds", async () => {
    for (const name of [rifle, boxA, boxB, fmj, tracer]) {
      await pc.acquire(name, "none", "inventory");
      await expect(inventory.locator("tr", { hasText: name })).toHaveCount(1);
    }
    // Nothing is installed in the rifle yet.
    await expect(inventory.getByRole("region", { name: "Magazines" }).locator("tr", { hasText: boxA }).locator("[data-installed-in]")).not.toContainText(rifle);
  });

  await table.beat("open the rifle's Workbench and install Box A", async () => {
    await openWorkbench(rifle);
    await workbench.locator("tr", { hasText: boxA }).getByRole("button", { name: "Install" }).click();
    await expect.poll(installed).toBe(boxA);
    await expect(workbench.locator("[data-workbench-magazine]")).toContainText(boxA);
  });

  await table.beat("set a two-FMJ, one-Tracer pattern and Refill Box A", async () => {
    const rows = workbench.locator("tr[data-pattern-row]");
    await expect(rows).toHaveCount(1);
    const quantity = rows.nth(0).getByRole("spinbutton");
    await quantity.fill("2");
    await quantity.press("Tab");
    await workbench.getByRole("button", { name: "Add Pattern Row" }).click();
    await rows.nth(1).getByRole("combobox").selectOption({ label: `${tracer} [T]` });
    await expect(workbench.locator("[data-workbench-preview] li")).toHaveText(["F ×2", "T ×1", "F ×2", "T ×1"]);
    await refill(6);
    await expect.poll(() => loadedOf(boxA)).toEqual(["F", "F", "T", "F", "F", "T"]);
    expect(await loose(fmj)).toBe(26);
    expect(await loose(tracer)).toBe(8);
    await closeWorkbench();
  });

  await table.beat("load the spare, Box B, with FMJ from its own Workbench", async () => {
    await openWorkbench(boxB);
    await refill(6);
    await expect.poll(() => loadedOf(boxB)).toEqual(["F", "F", "F", "F", "F", "F"]);
    expect(await loose(fmj)).toBe(20);
    await closeWorkbench();
  });

  await table.pending("fire three rounds from Box A in a fight", "no attack execution exists");

  await table.beat("the fight spends three of Box A's rounds", async () => {
    // Stands in for firing, which doesn't exist yet: removes three rounds
    // from the head of Box A and advances its pattern's phase, as an
    // attack will.
    await table.page.evaluate(async ({ hero, boxA }) => {
      const box = game.actors.getName(hero)!.items.getName(boxA)!;
      const storage = JSON.parse(JSON.stringify(box.system["storage"])) as { sequence: { ammunitionId: string; quantity: number }[]; pattern: { entries: { quantity: number }[]; position: number } };
      let remaining = 3;
      storage.sequence = storage.sequence.flatMap((run) => {
        const take = Math.min(run.quantity, remaining);
        remaining -= take;
        return run.quantity - take > 0 ? [{ ...run, quantity: run.quantity - take }] : [];
      });
      const cycle = storage.pattern.entries.reduce((sum, e) => sum + e.quantity, 0);
      storage.pattern.position = (storage.pattern.position + 3) % cycle;
      await box.update({ "system.storage": storage });
    }, { hero, boxA });
    await expect.poll(() => loadedOf(boxA)).toEqual(["F", "F", "T"]);
  });

  await table.beat("swap the rifle to the full Box B", async () => {
    await openWorkbench(rifle);
    await workbench.locator("tr", { hasText: boxB }).getByRole("button", { name: "Swap" }).click();
    await expect.poll(installed).toBe(boxB);
    const boxBRow = inventory.getByRole("region", { name: "Magazines" }).locator("tr", { hasText: boxB });
    await expect(boxBRow.locator("[data-installed-in]")).toContainText(rifle);
    await expect(boxBRow.locator("[data-contents]")).toHaveText("6 / 6");
    await closeWorkbench();
  });

  await table.beat("inspect Box A and Top it Up along its pattern", async () => {
    await openWorkbench(boxA);
    await expect(workbench.locator("[data-workbench-count]")).toHaveText("3 / 6");
    await workbench.getByRole("button", { name: "Top-Up" }).click();
    // The new rounds go in front, continuing the pattern backward.
    await expect.poll(() => loadedOf(boxA)).toEqual(["F", "F", "T", "F", "F", "T"]);
    expect(await loose(fmj)).toBe(18);
    expect(await loose(tracer)).toBe(7);
  });

  await table.beat("unload Box A back into the pack", async () => {
    await workbench.getByRole("button", { name: "Unload" }).click();
    await expect.poll(() => loadedOf(boxA)).toEqual([]);
    await closeWorkbench();
  });

  await table.beat("everything is accounted for: what was fired is gone, nothing duplicated", async () => {
    // 30 FMJ and 10 Tracer, less the two FMJ and one Tracer fired.
    expect(await loose(fmj)).toBe(22);
    expect(await loose(tracer)).toBe(9);
    expect(await loadedOf(boxB)).toHaveLength(6);
    expect(await installed()).toBe(boxB);
    const magazines = inventory.getByRole("region", { name: "Magazines" });
    await expect(magazines.locator("tr", { hasText: boxB }).locator("[data-installed-in]")).toContainText(rifle);
    await expect(magazines.locator("tr", { hasText: boxA }).locator("[data-contents]")).toHaveText("0 / 6");
  });

  await table.close(pc.root);
});
