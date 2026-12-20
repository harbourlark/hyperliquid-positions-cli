# hyperliquid-positions-cli

Read-only TypeScript CLI and library to inspect live Hyperliquid perpetual positions, account margin summaries, open orders, spot balances, recent fills, and vault deposits for any wallet address.

Zero API keys required. All queries use Hyperliquid's public read-only info endpoints through [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api).

## Features

- Inspect one or multiple `0x...` Hyperliquid wallets in parallel
- Live perpetual positions sorted by notional value with mark prices, unrealised PnL, ROE, leverage, margin used, and liquidation prices
- Optional open orders (`--orders`), non-zero spot balances (`--spot`), active vault deposits (`--vaults`), and recent fills (`--fills <n>`)
- Output as aligned terminal tables (`table`), structured `json`, or `csv`
- Live polling mode (`--watch <seconds>`) and `--testnet` support
- Full TypeScript library exports reusing `@siebly/hyperliquid-api` types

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

Use it as a library in your own project:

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

Export positions as JSON or CSV:

```bash
node dist/cli.js 0xdfc24b077bc1425ad1dea75bcb6f8158e10df303 --format json
node dist/cli.js 0xdfc24b077bc1425ad1dea75bcb6f8158e10df303 --format csv > positions.csv
```

Poll every 15 seconds:

```bash
node dist/cli.js 0xdfc24b077bc1425ad1dea75bcb6f8158e10df303 --watch 15
```

## Library usage

```ts
import { fetchWalletSnapshot } from 'hyperliquid-positions-cli';

const snapshot = await fetchWalletSnapshot('0xdfc24b077bc1425ad1dea75bcb6f8158e10df303', {
  includeOrders: true,
  includeSpot: true,
  fillsLimit: 5,
});

console.log(snapshot.accountValue, snapshot.positions.length);
```

## Underlying SDK

Built with [`@siebly/hyperliquid-api`](https://siebly.io/sdk/hyperliquid/javascript) ([docs](https://docs.siebly.com/hyperliquid/) | [GitHub](https://github.com/sieblyio/hyperliquid-api)).

## Licence

MIT
