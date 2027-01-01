# Contributing

Thank you for helping. Bug reports, questions and pull requests are all welcome.

> [!CAUTION]
> **Found a way around Shield, or a vulnerability in Strapi? Do not open an issue or a pull request.** Report it [privately](.github/SECURITY.md). This also goes for tests, comments and commit messages: once they are pushed, they are public.

## Layout

| Path                                      | What it is                                                            |
| ----------------------------------------- | --------------------------------------------------------------------- |
| `packages/plugin-shield/server/src`       | The plugin. `bootstrap.ts` puts everything together, so start there.  |
| `packages/plugin-shield/server/src/rules` | One file per rule, or per group of related rules                      |
| `packages/plugin-shield/server/tests`     | Unit tests                                                            |
| `playgrounds/app`                         | A real Strapi app that the plugin is tested in                        |
| `playgrounds/app/tests/replay`            | Attacks played through, and normal traffic that must never be refused |

## Set up

You need Node 22 (see `.nvmrc`) and pnpm (`corepack enable`).

```bash
git clone https://github.com/strapi-community/plugin-shield.git
cd plugin-shield
pnpm install
```

## Test

| Command                         | What it does                                                                                                |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `pnpm lint`                     | Checks formatting. `pnpm format` fixes it.                                                                  |
| `pnpm test:unit`                | Unit tests, a few seconds                                                                                   |
| `pnpm test:ts`                  | Type check                                                                                                  |
| `pnpm test:app`                 | Builds the plugin and tests it in Strapi, about a minute. `pnpm test:app -- lockdown` runs one file.        |
| `scripts/test-version.sh 5.0.0` | The same with another version of Strapi, from the package as it would be published. Run `pnpm build` first. |

## What makes a good change

- **Test first.** Write a test, see it fail, then fix it.
- **Normal traffic comes first.** Blocking something normal is worse than missing something odd. Only block what no real visitor does, and report the rest.
- **Never block by address alone.** Addresses can be forged, and shared by a whole office.
- **Never let a stranger lock people out.** Ask what happens if someone triggers your rule on purpose, with somebody else's email.
- **Never log secrets.** No passwords, tokens or searched values, also not in the text of an error.
- **An ordinary request costs no database query.** A test checks this.
- **A broken rule lets the request through.** Only lockdown refuses when in doubt.
- **No runtime dependencies.** What Shield needs, it takes from the project's own Strapi.

## Commits and pull requests

Titles follow [Conventional Commits](https://www.conventionalcommits.org): `feat: …`, `fix: …`, `docs: …`, `test: …`, `refactor: …`, `ci: …` or `chore: …`. A check runs on every commit and pull request.

Pull requests are squashed. The title becomes the commit on `main`, and `feat` and `fix` become lines in the changelog, so write them for the people who use the plugin. Start the text after the type with a small letter.

## Releases

For maintainers. A merge never publishes anything, and every publish waits for a maintainer to approve the `npm` environment.

|            | Version                       | npm tag                    | How                                                    |
| ---------- | ----------------------------- | -------------------------- | ------------------------------------------------------ |
| Release    | `1.2.0`                       | `latest`                   | Publish the draft release on GitHub                    |
| Prerelease | `1.2.0-beta.0`                | `beta`, or `alpha` or `rc` | Run the `publish` workflow, channel `prerelease`       |
| Experiment | `0.0.0-experimental.<commit>` | `experimental`             | Put the label `publish-experimental` on a pull request |

The npm tag follows from the version, and nothing but a release can become `latest`.

**A release**

1. A pull request named `chore: release x.y.z` collects what was merged. Its checks start once a maintainer approves them. Merging it creates a **draft** release.
2. Publish the draft. The next release pull request only appears after that.
3. Approve the `npm` environment.

**A prerelease** is built from the branch or commit you name in `ref`. Its version is not committed anywhere.

**An experiment** is for trying a change in a real project before it is merged. The label is taken off again at once, and a comment on the pull request says how to install the build. For another build, put it on again. It only works for branches in this repository, not for forks. Install it by its exact version: the tag moves with every build.

By taking part, you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).
