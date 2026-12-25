# Releasing

How a version of 100DOS reaches Foundry users. For installing it, see the
README.

## How it works

| Piece | Role |
|---|---|
| `scripts/release/` | Packages, checks and publishes. The same code runs locally and in GitHub Actions |
| `.github/workflows/package.yml` | Checks and packages a candidate on every pull request to `main`, or when run by hand. Read-only: it can't publish |
| `.github/workflows/release.yml` | Runs only when a `v*` tag is pushed. Runs `package.yml`, then publishes the candidate it built |
| GitHub release `v<version>` | Holds `100dos.zip` and `system.json`. Never changed once published |
| `release` branch | Holds one file, `system.json`: the manifest of the version Foundry installs and updates to |

Foundry reads
`https://raw.githubusercontent.com/AugmenTab/100dos/release/system.json`.
The `release` branch moves only after the GitHub release is published and its
files have been downloaded again and compared, so a failure before then leaves
the previous version installable. There is one channel: alphas, betas,
release candidates and stable versions all go to it, and it only moves to a
higher version. The workflow creates the branch on the first release; don't
merge it or commit to it, except to restore a manifest (below).

`static/system.json` keeps `url`, `manifest` and `download` blank. Packaging
fills them in, so a development build never advertises a release.

## Preparing a version

1. Set the version in `static/system.json`, `package.json` and
   `package-lock.json`. For the last two, run
   `docker compose run --rm dev npm version <version> --no-git-tag-version`.
   Packaging fails unless every declaration and the tag agree.
   - Versions are `MAJOR.MINOR.PATCH`, optionally with a prerelease part:
     `0.1.0-alpha.2`, `0.1.0-beta.1`, `0.1.0-rc.1`, `0.1.0`.
   - Any prerelease part marks the GitHub release as a prerelease.
   - **Foundry never offers a stable version to someone on a prerelease of the
     same number.** Its comparison isn't semver: `0.1.0-alpha.1` →
     `0.1.0-beta.1` → `0.1.0-rc.1` are each offered, but `0.1.0` isn't newer
     than any of them. Follow a prerelease with a stable version of a higher
     number (`0.1.0-rc.1` → `0.1.1`), or tell testers to reinstall. The
     preflight warns when it applies.
2. Write `docs/releases/<version>.md`, for players and GMs. It becomes the
   release's text, and must name the version and the installation URL.
3. Run the checks:
   ```sh
   scripts/release-check   # clean npm ci, typechecks, lint, unit tests, package
   scripts/ui-test         # browser tier and live Foundry; local only
   ```
   The candidate is left in `release-build/`. `dist/` isn't touched.
4. Open a pull request. Its **Package** run has the same checks and offers the
   candidate for download.

If a build makes a new kind of file, packaging stops until
`scripts/release/archive.ts` says whether it ships.

## Releasing it

After the pull request is merged, from an up-to-date `main`:

```sh
git switch main && git pull --ff-only
docker compose run --rm dev npm run release:preflight
git tag -a v<version> -m "100DOS <version>"
git push origin v<version>
```

The preflight only reads. It checks that the versions agree, the notes exist,
the tree is clean, the commit is one `main` itself has pointed to, the tag and
release don't exist, and the version isn't lower than the one distributed. The
tag must be annotated (`-a`).

Watch the run:

```sh
gh run list --workflow release.yml
gh run watch <run id> --exit-status
```

## Verifying it

A green run isn't enough. As an ordinary user would:

```sh
curl -fsSL https://raw.githubusercontent.com/AugmenTab/100dos/release/system.json
curl -fsSLO https://github.com/AugmenTab/100dos/releases/download/v<version>/100dos.zip
sha256sum 100dos.zip   # as in the Package job's summary
```

Then install it from the manifest URL in a Foundry that has never had the
system, and launch a new world.

## When a release fails partway

Use **Re-run failed jobs** on the same run (`gh run rerun <run id> --failed`).
It publishes the candidate that run already built, and each step first looks at
what is there:

| Stopped | What users have | What a rerun does |
|---|---|---|
| Before publishing (checks, draft, upload) | The previous version | Uploads only the files the draft lacks, checks them all, publishes |
| After publishing, before the `release` branch moved | The previous version; the new one is only on its release page | Checks the published files are this candidate's, then moves the branch |
| After the branch moved | The new version | Checks it and finishes. GitHub can serve the old manifest for about five minutes |

It never deletes or replaces a file. It stops, and changes nothing public,
when:

- **the published files aren't this candidate's.** Never replace them: release
  a new version;
- **the draft holds a different file, an extra one, or an upload that broke
  off.** Open the draft on the releases page, keep a copy of anything wanted,
  delete those files or the whole draft by hand, and rerun;
- **the release changed while it was being checked**: published, withdrawn,
  moved to another tag, or its files altered. Look at what changed, and rerun
  once it is as it should be;
- **there is more than one draft** for the tag. Delete the unwanted drafts and
  rerun;
- **the tag no longer names the commit** the candidate was built from. This is
  checked at the start, before publishing, and again before the `release`
  branch moves. Never move or delete a tag: release a new version;
- **a higher version is already distributed.**

If the checks fail because the tagged commit is wrong, fix it on `main` and
release the next version. A tag that never published anything can stay.

Releases are published one at a time. If several tags are pushed together,
GitHub may cancel one that is still waiting: rerun it.

A run's candidate is kept for 90 days. After that, rerun all jobs: the same
commit and tools make the same bytes, and different ones are refused.

## Restoring a previous manifest

If a published version turns out to be broken, put the previous manifest back
so that new installations get the older version. Start with nothing
uncommitted:

```sh
git status --short           # must print nothing
git fetch origin release
git switch release
git pull --ff-only origin release
git log --oneline            # one commit per version
git restore --source=<good commit> --staged --worktree -- system.json
git diff --cached            # the version and download address go back
git commit -m "Restore v<previous version>"
git push origin release
git switch main
```

Don't force-push, and leave the broken release and its tag as they are.
Foundry never downgrades, so anyone who already updated needs the next, higher
version. Don't rerun the broken version's workflow afterwards: it would
distribute it again. This doesn't work for the first release, which has no
previous manifest.
