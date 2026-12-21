# Changelog

## 0.1.1 (2026-12-21)

- Added lazy per-network `RestClient` cache (`src/clients.ts`) with `getHyperliquidRestClient`, `clearClientCache`, and `getCachedNetworks`.
- Added strict input validation, address deduplication, and per-request `timeoutMs` handling (`src/validation.ts`).
- Added `fetchWalletSnapshots` batch helper that shares a single `getAllMids()` request across all wallets.
- Hardened CLI entrypoint with `realpathSync` direct-execution guard, `--version` / `-v`, `--timeout <ms>`, exit code `2` on usage errors, and clean `SIGINT`/`SIGTERM` teardown in `--watch` mode.
- Added zero-key live mainnet `npm run smoke` verification script and excluded smoke output from published npm tarballs.
- Expanded `README.md` and added `SECURITY.md`, `CONTRIBUTING.md`, and `CHANGELOG.md`.

## 0.1.0 (2026-12-19)

- Initial release of `hyperliquid-positions-cli` powered by `@siebly/hyperliquid-api`.
