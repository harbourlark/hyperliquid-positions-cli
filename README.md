# hyperliquid-positions-cli

[![npm](https://img.shields.io/npm/v/hyperliquid-positions-cli.svg)](https://www.npmjs.com/package/hyperliquid-positions-cli)

Read-only TypeScript CLI and library to inspect and analyse Hyperliquid perpetual positions, margin utilisation, liquidation buffers, directional exposure, open orders, spot balances, recent fills, and vault deposits for any wallet address.

Powered by [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api) ([Hyperliquid SDK docs](https://docs.siebly.com/hyperliquid/) | [siebly.io](https://siebly.io) | [siebly.com](https://siebly.com)). Zero API keys or private keys required.

## Features

- Inspect any Hyperliquid wallet address (or batch multiple addresses sharing a single `getAllMids()` call)
- Perpetual positions with side, size, entry price, live mark price, notional value, unrealised PnL, ROE %, leverage, margin used, and liquidation price
- Built-in risk analytics (`--risk` flag and zero-network `hyperliquid-positions-cli/analytics` subpath): margin utilisation %, effective leverage, long/short/net exposure, liquidation buffer distance & risk tiers (`critical`, `warning`, `moderate`, `safe`), position ranking, and multi-wallet portfolio coin exposure rollups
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

Include risk analytics, open orders, spot balances, vault deposits, and recent fills:

```bash
node dist/cli.js 0xdfc24b077bc1425ad1dea75bcb6f8158e10df303 --risk --all
```

Export JSON or CSV for multiple wallets (including multi-wallet portfolio risk summary):

```bash
hyperliquid-positions 0xWalletA 0xWalletB --risk --format json
hyperliquid-positions 0xWalletA,0xWalletB --risk --format csv > risk.csv
```

Watch a wallet every 10 seconds on testnet:

```bash
hyperliquid-positions 0xWalletA --testnet --risk --watch 10 --timeout 15000
```

## Library usage

```ts
import { fetchWalletSnapshot, fetchWalletSnapshots } from 'hyperliquid-positions-cli';
import {
  aggregatePortfolioRisk,
  rankPositions,
  summariseWalletRisk,
} from 'hyperliquid-positions-cli/analytics';

const snapshot = await fetchWalletSnapshot('0xdfc24b077bc1425ad1dea75bcb6f8158e10df303', {
  includeOrders: true,
  includeSpot: true,
  includeVaults: true,
  fillsLimit: 10,
  timeoutMs: 15_000,
});

const risk = summariseWalletRisk(snapshot);
const nearest = rankPositions(snapshot.positions, {
  sortBy: 'liquidation-distance',
  limit: 5,
});

console.log(risk.marginUtilisationPct, risk.effectiveLeverage, nearest[0]?.position.coin);

// Batch query multiple wallets sharing a single getAllMids() call
const batch = await fetchWalletSnapshots([
  '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303',
]);
const portfolio = aggregatePortfolioRisk(batch);
console.log(portfolio.totalAccountValue, portfolio.topCoinsByNotional.slice(0, 5));
```

## Verification

Run the typecheck, deterministic unit tests, and zero-key live mainnet smoke suite:

```bash
npm run typecheck
npm test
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
| Binance | [`binance`](https://www.npmjs.com/package/binance) | [sieblyio/binance](https://github.com/sieblyio/binance) |
| Bybit | [`bybit-api`](https://www.npmjs.com/package/bybit-api) | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) |
| OKX | [`okx-api`](https://www.npmjs.com/package/okx-api) | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) |
| Bitget | [`bitget-api`](https://www.npmjs.com/package/bitget-api) | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) |
| KuCoin | [`kucoin-api`](https://www.npmjs.com/package/kucoin-api) | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) |
| Gate.io | [`gateio-api`](https://www.npmjs.com/package/gateio-api) | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) |
| Coinbase | [`coinbase-api`](https://www.npmjs.com/package/coinbase-api) | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) |
| Kraken | [`@siebly/kraken-api`](https://www.npmjs.com/package/@siebly/kraken-api) | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | [`@siebly/htx-api`](https://www.npmjs.com/package/@siebly/htx-api) | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |

## Related tools

- [`hyperliquid-api-mcp`](https://github.com/harbourlark/hyperliquid-api-mcp) - MCP server for Hyperliquid market data and account state
- [`hyperliquid-cli`](https://github.com/harbourlark/hyperliquid-cli) - Terminal CLI for Hyperliquid markets, candles, funding, and order books
- [`hyperliquid-ws-stream`](https://github.com/harbourlark/hyperliquid-ws-stream) - Typed Hyperliquid WebSocket streaming toolkit
- [`hyperliquid-vault-tracker`](https://github.com/harbourlark/hyperliquid-vault-tracker) - Read-only Hyperliquid vault analytics CLI

## License

MIT
