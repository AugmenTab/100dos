# Regression: Sable-127

`test/regressions/sable-127.spec.ts` builds the reference character
Sable-127 from a blank Actor, through the sheet, and checks that the result
is the character the owner built by hand: the same authored data, the same
derived values, and the same after its sheet is reopened and after the
Foundry client reloads.

## Running it

It runs with the rest of the Playwright suite, in its own project:

```bash
npx playwright test --project=regressions
```

It takes about a minute. It uses fixed world Item ids and one Actor name,
so run repeats one at a time (`--repeat-each=N --workers=1`).

## How it builds the character

Everything authored on the Actor is entered through the UI, in the order
of `fixtures/sable-127/construction.ts`:

- the Actor is created from the Actors sidebar, and its Dashboard filled in;
- Items are dragged from the Items sidebar onto the sheet: the Soldier
  Type, Language Stamps, Skills, Educations, Templates, Traits (with their
  granted Items), Abilities and the armor;
- XP goes through the purchase prompts: acquisitions, Basics advancements
  and upgrades, Skill and Education training changes, Weapon and Faction
  Trainings, and the Starting XP reward from Record → XP;
- the free acquisitions' zero-value ledger entries are deleted with the
  ledger's Delete controls;
- the Security Skill record is filled in with the Skills tab's Edit dialog,
  and Lifestyle: Hunter's Change retargeted in its owned Item sheet;
- Support Points is pinned and shown in Combat from its owned Item sheet;
- current Wounds and Luck are set on the Dashboard, and the medical history
  is set and resolved with the Medical page's controls.

Foundry's document API is used only to stock the world with the standalone
Items (`fixtures/sable-127/world-items.json`), to clean up before and after,
and to read state for the assertions.

## Fixtures

`test/regressions/fixtures/sable-127/`:

- `reference.json`: the owner's "Export Data" of the original Sable-127,
  unmodified. It is only ever the expected result; nothing is built from it.
- `world-items.json`: the standalone content the original was built from,
  as the world it was built in holds it, with each Item's id kept. Templates
  and Traits keep their id when dropped, and Change sources, granted Items'
  Changes and description links name these ids, so keeping them lets those
  references resolve as they did there. Carry Weight existed only on the
  Actor; its world definition is the embedded copy without Actor state.
- `construction.ts`: the ordered construction steps, as data.
- `expected-derived.json`: every prepared value (the fields preparation
  publishes onto `actor.system`, and the derivation's stages apart from the
  Item collection and containment). It was captured once from an isolated
  import of `reference.json` into the test world, checked against the
  checkpoints below, and committed. It is never regenerated from the
  constructed Actor. Its Item ids are the reference's.

## What is compared

1. Checkpoints, by value: STR 90, TOU 61, Mythic STR 7, Mythic TOU 5,
   Carry 211, Lift 633, Push 1,055, Languages 3 / 3, Natural Healing 2,
   Assisted Healing 6, Full Recovery 8 hours, primary Energy Shield maximum
   125 with Integrity 125, remaining delay 0, rate 50 and delay 2; XP earned
   20,000, spent 21,100, available −1,100, Tier 6; 30 ledger entries (1
   reward, 29 purchases); 27 embedded Items, 5 of them granted; the two
   medical control Effects.
2. The whole exported Actor (what "Export Data" writes) against
   `reference.json`, semantically.
3. Every prepared value against `expected-derived.json`, semantically.
4. On screen: Evasion and Aeronautics pinned on the Dashboard, Support Points
   in Quick Use, and Validate Actor reporting no problems.

All of it is asserted once the character is built, again after the sheet is
closed and reopened, and again after a full client reload.

## Normalization

`test/regressions/support/semantic.ts` normalizes both sides before
comparing, by these rules and no others:

- Generated ids become identities: an embedded Item is `<item:type:name>`,
  an XP ledger entry `<xp#position>`, a Language or Faction Training record
  key its name. They are replaced wherever they appear (including as a
  segment of a `:`-joined contribution key), so a link to the wrong record
  still differs.
- User ids become `<user>`.
- Dropped: `_stats.createdTime`, `modifiedTime`, `lastModifiedBy` and
  `exportSource`, each ledger entry's `realTime`, and an Effect's
  `start.time`. The last is the world clock when the Effect was made: the
  shared test world's clock has moved on, the reference world's was 0.
- Embedded Items and Effects compare by identity, not collection order.
  `contributions`, `advancementContributions`, `childItemIds` and
  `supplementItemIds` compare as multisets. Ledger order, grant order and
  grant slots are compared as stored.

Nothing else is ignored: any extra or missing record fails, and a failure
lists each differing path with the expected and actual values.

## Differences found in the reference

Two parts of the original were edited on the Actor after acquisition, so the
standalone Items alone don't produce them. The regression repeats those
edits through the UI instead of changing the inputs:

- The world's Security Skill is a blank stub (Basic, no Characteristics,
  costs 0). The original's Security record is Advanced, Fieldcraft, INT,
  300 / 500 / 700.
- The world's Lifestyle: Hunter (1-5) adds +3 to WFR Tests; the original's
  copy adds +3 to the WFR Characteristic.
