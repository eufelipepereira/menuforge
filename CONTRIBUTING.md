# Contributing to MenuForge

Thanks for helping restaurants onboard faster.

## Ground rules

- **Never invent data.** If an extractor can't read a price, it emits `null` + a warning. PRs that guess prices will be asked to change.
- **Deterministic first.** New structured formats (XML dialects, CSV layouts, platform exports) should be parsers, not prompts.
- **Zero runtime dependencies.** Dev dependencies only. Node ≥ 18 built-ins (`fetch`, `node:test`) are the toolbox.
- **No real menus, keys or customer data** in issues, tests or examples. Fictional fixtures only — see `examples/`.

## Adding a parser

1. Add `src/parsers/<format>.ts` returning a normalized `Menu` (use `normalizeMenu`).
2. Wire format detection in `src/forge.ts`.
3. Add a fictional example in `examples/` and tests in `tests/`.
4. Document the mapping in `docs/schema.md`.

## Adding a provider

Implement the `Provider` interface (`src/types.ts`) — see `docs/providers.md`. Mock `fetch` in tests; never call a real API in CI.

## Running checks

```bash
npm install
npm test
npm run demo
```

All three must pass before a PR is merged.
