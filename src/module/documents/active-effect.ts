import type { PcSystem } from "../actors/pc.js";
import { grantedStatuses } from "../items/effect.js";
import { STATUS_ICONS } from "../status.js";
import { MANAGED_TRACKER, controlSupplies, trackerFlag } from "../status-grants.js";

// The Actor's view of which Effect Items contribute this preparation
// (documents/actor.ts sets it before native effects apply).
type ContributingActor = Actor & { statusContributing?: ReadonlySet<string> };

// Native ActiveEffects, with the system's managed Status trackers
// (status-grants.ts). Every other effect behaves exactly as core's.
export class Dos100ActiveEffect extends ActiveEffect {
  // A tracker's statuses, name and image come from its source, each
  // preparation: the Effect Item's granted Statuses, or the control's one.
  override prepareBaseData(): void {
    super.prepareBaseData();
    const flag = trackerFlag(this, game.system.id);
    if (!flag) return;
    this.statuses.clear();
    if (flag.kind === "control") {
      this.statuses.add(flag.status);
      this.name = game.i18n.localize(`DOS100.status.${flag.status}`);
      this.img = STATUS_ICONS[flag.status];
      return;
    }
    const item = this.parent as Item | null;
    if (!item || !("type" in item) || item.type !== "effect") return;
    for (const id of grantedStatuses(item.system as { statuses?: unknown[] })) this.statuses.add(id);
    this.name = item.name;
    this.img = item.img;
  }

  // A tracker applies only while its source supplies its Statuses: an
  // owned Effect Item that contributes (on, and not held off by its
  // granting Item) and grants any, or a control in a state that supplies
  // its Status. Nothing about time suppresses it.
  override get isSuppressed(): boolean {
    const flag = trackerFlag(this, game.system.id);
    if (!flag) return super.isSuppressed;
    const actor = this.actor as ContributingActor | null;
    if (!actor || actor.type !== "pc") return true;
    if (flag.kind === "control") return !controlSupplies(flag.status, (actor.system as PcSystem).medical);
    const item = this.parent as Item | null;
    return !(item && this.statuses.size > 0 && actor.statusContributing?.has(item.id));
  }

  // A tracker follows its source and is never edited or deleted on its
  // own; it goes with its Item or Actor.
  protected override async _preUpdate(changes: Record<string, unknown>, options: Record<string, unknown>, user: unknown): Promise<boolean | void> {
    if ((await super._preUpdate(changes, options, user)) === false) return false;
    if (options[MANAGED_TRACKER] !== true && trackerFlag(this, game.system.id)) return this._refuse();
  }

  protected override async _preDelete(options: Record<string, unknown>, user: unknown): Promise<boolean | void> {
    if ((await super._preDelete(options, user)) === false) return false;
    if (options[MANAGED_TRACKER] !== true && trackerFlag(this, game.system.id)) return this._refuse();
  }

  private _refuse(): false {
    ui.notifications?.warn(game.i18n.format("DOS100.status.errors.managedTracker", { name: this.name }));
    return false;
  }
}
