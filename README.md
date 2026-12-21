# hyperliquid-positions-cli

[![npm version](https://img.shields.io/npm/v/hyperliquid-positions-cli)](https://www.npmjs.com/package/hyperliquid-positions-cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >=20](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen)](https://nodejs.org)

Read-only TypeScript CLI and library to inspect live Hyperliquid perpetual positions, account margin summaries, open orders, spot balances, recent fills, and vault deposits for any wallet address.

Zero API keys required. All queries use Hyperliquid's public read-only `info` endpoints through [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api) ([docs](https://docs.siebly.com/hyperliquid/)).

## Architecture

```text
CLI / Library caller
  |
  +--> src/validation.ts  (0x address validation, case-insensitive dedupe, timeout bounds)
  |
  +--> src/clients.ts     (lazy per-network @siebly/hyperliquid-api RestClient cache)
  |
  +--> src/client.ts      (shared allMids + parallel per-wallet summary/orders/spot/fills/vaults)
  |
  +--> src/format.ts      (aligned terminal table, JSON, or RFC-4180 CSV)
```

## Features

- Inspect one or multiple `0x...` Hyperliquid wallets in parallel with a single shared `getAllMids()` call
- Live perpetual positions sorted by notional value with mark prices, unrealised PnL, ROE, leverage, margin used, and liquidation prices
- Optional open orders (`--orders`), non-zero spot balances (`--spot`), active vault deposits (`--vaults`), and recent fills (`--fills <n>`)
- Output as aligned terminal tables (`table`), structured `json`, or `csv`
- Live polling mode (`--watch <seconds>`) with clean `SIGINT`/`SIGTERM` teardown, `--timeout <ms>`, and `--testnet` support
- Full TypeScript library exports reusing `@siebly/hyperliquid-api` types with zero hardcoded URLs

## Install from npm

Run it straight away with `npx`:

```bash
npx hyperliquid-positions-cli --help
```

Or install it globally to get the `hyperliquid-positions` command:

```bash
npm install -g hyperliquid-positions-cli
hyperliquid-positions --help
```

Use it as a library in your own TypeScript or Node.js project:

```bash
npm install hyperliquid-positions-cli
```

## Quick start

```bash
npm install
npm run build
node dist/cli.js 0xdfc24b077bc1425ad1dea75bcb6f8158e10df303
```

Include open orders, spot balances, vault deposits, and recent fills:

```bash
node dist/cli.js 0xdfc24b077bc1425ad1dea75bcb6f8158e10df303 --all
```

Export JSON or CSV for multiple wallets:

```bash
hyperliquid-positions 0xWalletA 0xWalletB --format json
hyperliquid-positions 0xWalletA,0xWalletB --format csv > positions.csv
```

Watch a wallet every 10 seconds on testnet:

```bash
hyperliquid-positions 0xWalletA --testnet --watch 10 --timeout 15000
```

## Library usage

```ts
import { fetchWalletSnapshot, fetchWalletSnapshots } from 'hyperliquid-positions-cli';

const snapshot = await fetchWalletSnapshot('0xdfc24b077bc1425ad1dea75bcb6f8158e10df303', {
  includeOrders: true,
  includeSpot: true,
  includeVaults: true,
  fillsLimit: 10,
  timeoutMs: 15_000,
});

console.log(snapshot.accountValue, snapshot.positions.length);

// Batch query multiple wallets sharing a single getAllMids() call
const batch = await fetchWalletSnapshots([
  '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303',
]);
console.log(batch.map((w) => ({ address: w.address, positions: w.positions.length })));
```

## Verification

Run the zero-key live mainnet smoke suite:

```bash
npm run typecheck
npm run smoke
```

## Security and API key best practices

This CLI is strictly read-only and never handles private keys. If you extend it with authenticated trading or account management using Siebly SDKs:

- On Hyperliquid, use an approved **API wallet** (agent wallet) rather than your main wallet private key.
- On centralised exchanges, always apply **strict IP whitelists** and grant API keys only the **minimum permissions** needed for the required capabilities.

## Siebly TypeScript SDK ecosystem

Built with [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api) from [Siebly](https://siebly.io) ([siebly.com](https://siebly.com) | [docs.siebly.com](https://docs.siebly.com)). Siebly maintains 10 active MIT-licensed TypeScript/Node.js exchange SDKs:

| Exchange | npm package | GitHub repository |
| --- | --- | --- |
| Hyperliquid | [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| Binance | [`binance`](https://www.npmjs.com/package/binance) | [tiagosiebler/binance](https://github.com/tiagosiebler/binance) |
| Bybit | [`bybit-api`](https://www.npmjs.com/package/bybit-api) | [tiagosiebler/bybit-api](https://github.com/tiagosiebler/bybit-api) |
| OKX | [`okx-api`](https://www.npmjs.com/package/okx-api) | [tiagosiebler/okx-api](https://github.com/tiagosiebler/okx-api) |
| Bitget | [`bitget-api`](https://www.npmjs.com/package/bitget-api) | [tiagosiebler/bitget-api](https://github.com/tiagosiebler/bitget-api) |
| KuCoin | [`kucoin-api`](https://www.npmjs.com/package/kucoin-api) | [tiagosiebler/kucoin-api](https://github.com/tiagosiebler/kucoin-api) |
| Gate.io | [`gateio-api`](https://www.npmjs.com/package/gateio-api) | [tiagosiebler/gateio-api](https://github.com/tiagosiebler/gateio-api) |
| Coinbase | [`coinbase-api`](https://www.npmjs.com/package/coinbase-api) | [tiagosiebler/coinbase-api](https://github.com/tiagosiebler/coinbase-api) |
| Kraken | [`@siebly/kraken-api`](https://www.npmjs.com/package/@siebly/kraken-api) | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | [`@siebly/htx-api`](https://www.npmjs.com/package/@siebly/htx-api) | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |

## Related tools

- [`hyperliquid-api-mcp`](https://github.com/harbourlark/hyperliquid-api-mcp) - MCP server for Hyperliquid market data and account state
- [`hyperliquid-cli`](https://github.com/harbourlark/hyperliquid-cli) - Terminal CLI for Hyperliquid markets, candles, funding, and order books
- [`hyperliquid-ws-stream`](https://github.com/harbourlark/hyperliquid-ws-stream) - Typed Hyperliquid WebSocket streaming toolkit
- [`hyperliquid-vault-tracker`](https://github.com/harbourlark/hyperliquid-vault-tracker) - Read-only Hyperliquid vault analytics CLI

## License

MIT
