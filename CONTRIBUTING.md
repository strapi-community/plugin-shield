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

Pull requests are squashed. The title becomes the commit on `main`, and `feat` and `fix` become lines in the changelog, so write them for the people who use the plugin.

## Releases

For maintainers. Nothing is ever published by a merge.

1. A pull request named `chore: release x.y.z` collects what was merged. Merging it creates a **draft** release.
2. Publish the draft on GitHub.
3. The `publish` workflow starts and waits for a maintainer to approve the `npm` environment.

For a prerelease, run the `publish` workflow by hand from `main`, with a version such as `0.2.0-beta.0`. It is published under the `next` tag.

By taking part, you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).
