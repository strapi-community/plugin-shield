## What changed and why

<!-- What it does, and the need or the failure behind it. -->

Closes #

## Checklist

- [ ] The title follows [Conventional Commits](https://www.conventionalcommits.org), such as `fix: allow time filters`. It becomes the commit on `main` and the line in the changelog.
- [ ] There is a test that fails without this change.
- [ ] `pnpm lint`, `pnpm test:unit`, `pnpm test:ts` and `pnpm test:app` pass.
- [ ] A new or stricter rule: `tests/replay/normal.test.js` shows that normal traffic still gets through.
- [ ] Nothing here describes a vulnerability that is not public, in code, comments, tests or commit messages. [Report those privately](https://github.com/strapi-community/plugin-shield/security/advisories/new).
- [ ] No log line or alert contains a password, a token, or a value someone searched for.
- [ ] The README is updated, if people will notice the change.

## Notes for the reviewer

<!-- What you could not test, and what you left out on purpose. -->
