# Project status

Open work for Foundry VTT v14, reviewed against [733bfb4](https://github.com/AugmenTab/100dos/tree/733bfb4e65ed8b4ccf3f9e3e482a2ee74fd165a2) on 30 December 2026. No release is assigned here. See the [alpha release notes](releases/0.1.0-alpha.1.md) for shipped behavior and [architecture](architecture.md) for implementation decisions.

## PC sheet

| Surface | Outstanding work |
| --- | --- |
| Features and Inventory | Resolve the empty Miscellaneous tables and disabled Add controls. Consider removing both sections until they have a content source. |
| Effects | The Status book buttons have no rules destination. Decide how to locate a compendium Journal Entry and handle missing content. |
| Record → Basics | Review access to the sensory mode selector, including a possible move to the Dashboard. Check keyboard focus after saving Creation Points. |
| Granted Items | Cycling a parent's activation writes its state to each linked child. Reproduce with a manually disabled Trait and decide how to preserve the user's choice. |

### Checks before sharing the sheet with NPCs

These are verification tasks. Record a defect only when a check fails.

- Exercise the same Actor from multiple windows. Check that ordinary form submissions preserve unrelated edits, especially across the Dashboard, Medical and Basics. Verify temporary Wounds, resource boundaries and persistence after reload.
- Confirm the XP Tier rule with earned and spent XP on opposite sides of a threshold. Check purchases, refunds and ledger corrections against that decision.
- Check keyboard navigation, narrow widths, scroll retention, tooltips and focus after re-rendering. Extend the [Sable-127 regression](regression-sable-127.md) with representative characters and creatures from the other expansions.

## Character and Actor features

These require new behavior even when their controls will appear on an existing sheet.

- **Character composition.** Distinguish an absent Characteristic from zero in derivation, formulas, Tests and display. Clarify the scope of Mythic Characteristics. Define how Items grant alternate movement modes and Sprint alongside Actor overrides.
- **Grants and creation.** Support Skill and Education Grants with training levels and preserve independent purchases. Use Template and Trait categories to filter future wizard choices without restricting manual acquisition. Decide whether to seed default Skills.
- **Loadouts.** Support one-time PC equipment acquisition and selectable NPC presets. Preserve general inventory, isolate inactive contents from loot and avoid regenerating gear on recalculation.
- **NPCs.** Prepare statistics by Bestiary Rank, configure Mythic advancement and keep XP Payout separate from the ledger. Account for equipment and Template payout modifiers. Verify that unlinked Tokens remain independent.
- **Other Actors.** Vehicles need crew, mobility, sensors, armor, damage, Breakpoints and Weapon Points. Companion and Group ownership and shared resources remain undecided.

## Play and rules automation

| Area | Open work |
| --- | --- |
| Combat Tracker and time | Initiative entry, Action and Reaction history, active Reload and Charge, timed Effects, Tracer timing, shield recharge, Overheat, Spin and hourly or minute recovery. Explore cooldowns and incremental charge recovery separately. |
| Tests and Actions | Extended Tests, rerolls, resource costs, Luck recovery, structured situational adjustments, finer Change targets and formula-based Conditionals. Review the Attack dialog's per-Test details. |
| Weapons | Coordinated dual wielding, extra Arm assignments, backup targets, weapon drops, thrown Item retrieval, equipment Called Shots, attachments and complex ammunition Scatter. |
| Damage | Shared application history across Attack and Response cards, possible Undo, contextual Defenses, configurable Resistance damage, physical shields, armor layering, degradation and Breakpoint damage. |
| Medical | Authored Sublocations, injury resolution, treatment, bleeding, recurring recovery, regeneration, death prevention, implants and prostheses. Decide how to represent biological burden across settings. |
| Effects and Scenes | Automatic Status consequences, stacking, auras, advanced detection, lighting, movement triggers, cover and secondary impacts. Investigate [wall occlusion](https://github.com/AugmenTab/100dos/issues/4) and [destructible cover](https://github.com/AugmenTab/100dos/issues/5). |
| Inventory | Stackable Weapons, consolidation, per-instance charges, equipment slots, retrieval costs, transfers, trade and operation diagnostics. |
| Content and authoring | Formula paths in breakdowns, automatic Action identifiers, area template colors, spellcasting, martial disciplines, summoning, Support Points and campaign systems. |
| Integrations | Verify [Automated Animations and Item Piles](https://github.com/AugmenTab/100dos/issues/1) against v14, including linked Items and loot eligibility. |

### Specific resolution gaps

- **Short-Range Penalty.** [Attack math](../src/module/execution/attack-math.ts) checks half the Weapon's own Reach, but [the execution context](../src/module/execution/use-context.ts) passes `weaponReach: null`. Supply the Weapon component separately from total Reach and test both distance thresholds.
- **Flashbang.** Resolve distance, minimum duration, operation order, Agility reduction, rounding, polarized visors and fuse timing.
- **Training.** Clarify when Faction Training affects use. Keep market restrictions separate from combat penalties.

## Persistence and coordination risks

Test concurrent edits, disconnected executors, uncertain write outcomes, shield reconciliation and inventory rollback before relying on automatic retries. Define migration and backup expectations for released worlds before changing persisted Actor or Item data.
