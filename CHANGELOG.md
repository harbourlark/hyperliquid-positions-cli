# Changelog

## Unreleased

- Add multi-wallet order history joined with recent fills, including cancellation and rejection reasons, partial fills, average execution prices, maker and taker quantities and market summaries (`order-history`, `fetchWalletOrderHistory`).

- Add cross-wallet position comparison with market overlap, directional similarity and offline analysis of saved JSON snapshots (`--compare`, `--from-file`, `compareWalletPositions`).

- Add read-only hypothetical price scenarios for current positions, with per-DEX totals, reported liquidation thresholds and table, JSON and CSV output (`--scenario`, `calculatePositionScenarios`).

- Add filtering and sorting for current positions by market, HIP-3 DEX, side, minimum value and result limit, while retaining whole-account totals and risk analytics (--coin, --side, --min-value, --sort, --limit, filterWalletPositions).

- Add liquidation history from account ledger entries and fills, with counterparty filtering, market summaries and table, JSON and CSV output (`--liquidations`, `fetchLiquidationHistory`).

- Add persistent wallet change tracking for positions, leverage, liquidation alerts, open orders, spot balances, vault equity and account value, with resumable state files, JSON Lines recording and table, JSON and CSV output (`--changes`, `createWalletChangeTracker`).

- Add paginated account history for fills and funding payments, with time ranges, market filters, per-market and daily summaries, incomplete-data warnings, and table, JSON and CSV exports (`--history`, `--since`, `--until`, `fetchAccountHistory`).

- Include positions and open orders on builder-deployed HIP-3 perp DEXs by default, with account totals summed across the default DEX and HIP-3 DEXs, a per-DEX breakdown (`dexAccounts`), and `--no-hip3` / `includeHip3: false` to opt out.
- Show spot pair names (for example `USOL/USDC`) instead of spot indexes (`@156`) in order and fill tables, and add `spotPairNames` to JSON.
- Keep spot balances with negative totals, which can occur under portfolio margin.
- Sort open orders newest first and note in tables when only the 25 most recent are shown.
- Accept `--flag=value` syntax, honour `--timeout` values above 10 seconds, and explain the expected address format in invalid address errors.
- Expand README with flag reference, captured mainnet example output, output fields, troubleshooting/FAQ, and security notes.

## 0.2.0 (2026-12-22)

- Added pure zero-network `hyperliquid-positions-cli/analytics` subpath (`computeLiquidationBuffer`, `rankPositions`, `summariseWalletRisk`, `aggregatePortfolioRisk`) for liquidation distance tiers, margin utilisation, effective leverage, directional net exposure, and multi-wallet coin exposure rollups.
- Added `--risk` CLI flag across `table`, `json`, and `csv` output formats, plus `formatRiskSummaryTable`, `formatPortfolioRiskTable`, and `formatRiskSummaryCsv` formatters.
- Added `exports` map (`.`, `./analytics`, `./format`, `./package.json`) to `package.json`.
- Added deterministic `node:test` unit test suite (`npm test`) wired into `prepublishOnly` and Node 20/22 CI, and extended `npm run smoke` to verify live mainnet risk analytics.

## 0.1.1 (2026-12-21)

- Added lazy per-network `RestClient` cache (`src/clients.ts`) with `getHyperliquidRestClient`, `clearClientCache`, and `getCachedNetworks`.
- Added strict input validation, address deduplication, and per-request `timeoutMs` handling (`src/validation.ts`).
- Added `fetchWalletSnapshots` batch helper that shares a single `getAllMids()` request across all wallets.
- Hardened CLI entrypoint with `realpathSync` direct-execution guard, `--version` / `-v`, `--timeout <ms>`, exit code `2` on usage errors, and clean `SIGINT`/`SIGTERM` teardown in `--watch` mode.
- Added zero-key live mainnet `npm run smoke` verification script and excluded smoke output from published npm tarballs.
- Expanded `README.md` and added `SECURITY.md`, `CONTRIBUTING.md`, and `CHANGELOG.md`.

## 0.1.0 (2026-12-19)

- Initial release of `hyperliquid-positions-cli` powered by `@siebly/hyperliquid-api`.
