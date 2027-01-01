# AGENTS.md

For AI coding agents. Read [CONTRIBUTING.md](CONTRIBUTING.md) first: it has the layout, the commands and the rules for a good change.

- **Never describe a vulnerability that is not public** in code, comments, tests, commit messages, issues or pull requests, and never name a route or a parameter because of one. Describe rules by what they do in general. Stop and tell the person you work for.
- Never put real customers, incidents, addresses or tokens in tests. Use `example.com` and invented data.
- Build before testing in the app: the playground uses `dist/`, not the source. `pnpm test:app` does both.
- `tests/two-factor.test.js` and `tests/end-users.node.js` are skipped unless Strapi has those features. Skipped is not passed.
- The clock in app tests can be moved with `advance()`. Strapi checks some tokens against the real clock.
- Never publish, tag or change a version by hand. See "Releases" in CONTRIBUTING.md.
