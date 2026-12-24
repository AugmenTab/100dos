import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  fullyParallel: true,
  // Each worker joins Foundry as its own dedicated [E2E] Gamemaster N user
  // (support/e2e-users.ts, support/session.ts) instead of sharing one
  // authenticated session, so concurrent workers no longer collide on a
  // single user's /join session slot. Earlier benchmarks found 4+ workers
  // slower than 3, but the shared resource was CPU spent on each client's
  // software-rendered game canvas, which support/session.ts now disables.
  // With it off the suite runs in ~40s at 3 workers, so there's been no
  // need to re-benchmark higher counts.
  workers: 3,
  retries: process.env.CI ? 1 : 0,
  reporter: [["line"], ["html", { open: "never" }]],
  globalSetup: "./test/e2e/support/global-setup.ts",
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://foundry-test:30000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    navigationTimeout: 30_000,
    actionTimeout: 15_000,
  },
  projects: [
    {
      name: "chromium",
      testDir: "test/e2e",
      testIgnore: "**/world-migration.spec.ts",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      // Writes Phase 01 documents through the raw socket. Every client
      // already connected builds them from the broadcast, where legacy
      // Items can be dropped; later updates to those Items then throw
      // "reading '_source'" in whichever unrelated test is running on that
      // client. Real Phase 01 data only ever loads at world launch, so this
      // runs alone, after everything else.
      name: "world-migration",
      testDir: "test/e2e",
      testMatch: "**/world-migration.spec.ts",
      dependencies: ["chromium", "simulations", "regressions", "regressions-combat", "regressions-canvas"],
      use: { ...devices["Desktop Chrome"] },
    },
    {
      // Player journeys (docs/adr-0001-player-simulations.md). They run
      // with everything else, and alone with --project=simulations. Every
      // run keeps a full trace, so any journey can be replayed step by step
      // in `npx playwright show-trace`; SIMULATION_SLOW_MO=<ms> slows the
      // browser down to watch one live with --headed.
      name: "simulations",
      testDir: "test/simulations",
      testMatch: "**/*.sim.ts",
      use: {
        ...devices["Desktop Chrome"],
        // A player's desk, not the 1280x720 default: at that size a PC sheet
        // covers the sidebar a journey drags from.
        viewport: { width: 1920, height: 1080 },
        trace: "on",
        launchOptions: { slowMo: Number(process.env.SIMULATION_SLOW_MO ?? 0) },
      },
    },
    {
      // Reference characters rebuilt from scratch through the sheet and
      // compared with an owner's export (docs/regression-sable-127.md).
      // They run with everything else, and alone with
      // --project=regressions. Played at the same desk as the simulations:
      // they drag from the sidebar onto an open sheet.
      name: "regressions",
      testDir: "test/regressions",
      testMatch: "**/*.spec.ts",
      testIgnore: "**/*-combat.spec.ts",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1920, height: 1080 },
      },
    },
    {
      // Sable's combat regression creates and deletes whole Actors for each
      // case. A client that is loading the world meanwhile can lose their
      // Items for good and then throws on each update to them (see
      // test/e2e/support/session.ts), so nothing else loads beside it.
      name: "regressions-combat",
      testDir: "test/regressions",
      testMatch: "**/*-combat.spec.ts",
      dependencies: ["chromium", "simulations", "regressions"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1920, height: 1080 } },
    },
    {
      // The Sable combat checks that need a drawn canvas. Activating a
      // Scene moves every drawn client to it, so this runs alone, after
      // the suites whose specs activate their own.
      name: "regressions-canvas",
      testDir: "test/regressions",
      testMatch: "**/*.canvas.ts",
      dependencies: ["chromium", "simulations", "regressions", "regressions-combat"],
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
