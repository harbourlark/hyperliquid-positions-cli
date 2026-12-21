# Contributing

Contributions are welcome. Keep changes focused, idiomatic TypeScript, and aligned with the project's read-only design.

## Development setup

```bash
npm install
npm run typecheck
npm run build
npm run smoke
```

## Guidelines

- Use `@siebly/hyperliquid-api` for all Hyperliquid transport and types rather than hand-rolling `fetch` calls or hardcoding endpoint URLs.
- Preserve existing public exports and CLI flags so downstream scripts do not break.
- Run `npm run typecheck && npm run build && npm run smoke && npm pack --dry-run` before opening a pull request.
