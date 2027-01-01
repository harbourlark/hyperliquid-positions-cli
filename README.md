# hyperliquid-positions-cli

[![npm](https://img.shields.io/npm/v/hyperliquid-positions-cli.svg)](https://www.npmjs.com/package/hyperliquid-positions-cli)

Read-only TypeScript CLI and library to inspect and analyse Hyperliquid perpetual positions, margin utilisation, liquidation buffers, directional exposure, open orders, spot balances, recent fills, and vault deposits for any wallet address.

Powered by [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api) ([Hyperliquid SDK docs](https://docs.siebly.com/hyperliquid/) | [siebly.io](https://siebly.io) | [siebly.com](https://siebly.com)). Zero API keys or private keys required.

## Features

- Inspect any Hyperliquid wallet address (or batch multiple addresses sharing the same market metadata and mid price requests)
- Perpetual positions on the default perp DEX and on builder-deployed HIP-3 perp DEXs (coins such as `xyz:GOLD`), with side, size, entry price, live mid price, notional value, unrealised PnL, ROE %, leverage, margin used, and liquidation price
- Built-in risk analytics (`--risk` flag and zero-network `hyperliquid-positions-cli/analytics` subpath): margin utilisation %, effective leverage, long/short/net exposure, liquidation buffer distance and risk tiers (`critical`, `warning`, `moderate`, `safe`), position ranking, and multi-wallet portfolio coin exposure rollups
- Optional open orders (`--orders`), non-zero spot balances (`--spot`), active vault deposits (`--vaults`), and recent fills (`--fills <n>`)
- Liquidation history (`--liquidations`): past market and backstop liquidations from fills and the account ledger, with separation of the wallet's own liquidations from counterparty fills
- Account history (`--history`, `--since`, `--until`): automatically paginated fills and funding payments over a time range, with per-market and daily summaries of volume, average buy and sell prices, closed PnL and funding, plus CSV and JSON exports
- Cross-wallet comparison (`--compare`): shared, opposing and wallet-specific positions, with offline analysis of saved JSON snapshots (`--from-file`)
- Output as aligned terminal tables (`table`), structured `json`, or `csv`
- Live polling mode (`--watch <seconds>`) with clean `SIGINT`/`SIGTERM` teardown, `--timeout <ms>`, and `--testnet` support
- Full TypeScript library exports reusing `@siebly/hyperliquid-api` types with zero hardcoded URLs

## Install from npm

Run it straight away with `npx`:

```bash
npx hyperliquid-positions-cli 0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2 --risk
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

Build from source:

```bash
git clone https://github.com/harbourlark/hyperliquid-positions-cli.git
cd hyperliquid-positions-cli
npm install
npm run build
node dist/cli.js 0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2
```

Node.js 20 or newer is required. The examples below use `hyperliquid-positions`; with `npx`, write `npx hyperliquid-positions-cli` instead, and from a source checkout use `node dist/cli.js`.

## Quick start

Show positions and account totals for one wallet:

```bash
hyperliquid-positions 0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2
```

Include risk analytics, open orders, spot balances, vault deposits, and recent fills:

```bash
hyperliquid-positions 0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2 --risk --all
```

Export JSON or CSV for multiple wallets (including multi-wallet portfolio risk summary):

```bash
hyperliquid-positions 0xWalletA 0xWalletB --format json
hyperliquid-positions 0xWalletA,0xWalletB --risk --format csv > risk.csv
```

Watch a wallet every 10 seconds on testnet:

```bash
hyperliquid-positions 0xWalletA --testnet --risk --watch 10 --timeout 15000
```

Use an address from the environment:

```bash
HYPERLIQUID_ADDRESS=0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2 hyperliquid-positions --spot
```

## Command and flag reference

```
hyperliquid-positions <0xAddress> [0xAddress2 ...] [options]
```

Addresses can be positional, passed with `--address`/`-a`, comma-separated, or mixed. Duplicates are removed case-insensitively. Flags that take a value accept `--flag value` or `--flag=value`.

| Flag | Default | Description |
| --- | --- | --- |
| `--address, -a <addr>` | | Wallet address, repeatable or comma-separated |
| `--format, -f <fmt>` | `table` | Output format: `table`, `json`, or `csv` |
| `--risk` | off | Add margin utilisation, effective leverage, net exposure, and liquidation buffer analytics |
| `--orders` | off | Include open orders on the default perp DEX, spot, and HIP-3 DEXs |
| `--spot` | off | Include non-zero spot balances |
| `--vaults` | off | Include vault deposits with equity above zero |
| `--fills <n>` | off | Include the `n` most recent fills (`1` to `500`) |
| `--all` | off | Same as `--orders --spot --vaults --fills 10` (an explicit `--fills` wins) |
| `--history <period>` | off | Show account history for a past period, such as `30m`, `12h`, `7d` or `2w` |
| `--since <time>` | | Show account history from this inclusive time; continues to now unless `--until` is set |
| `--until <time>` | now | Inclusive end of account history; by itself, reads the preceding seven days |
| `--coin <coins>` | all | Filter account history or current positions by market; repeatable or comma-separated |
| `--max-pages <n>` | `10` | Maximum history requests separately for fills and funding (`1` to `100`) |
| `--events` | off | Show individual fills and funding payments in history mode |
| `--liquidations` | off | Show past liquidations; combine with history time and market filters. Defaults to the previous seven days |
| `--include-counterparty` | off | With `--liquidations`, include fills where the wallet took the other side of another user's liquidation |
| `--no-hip3` | off | Only read the default perp DEX; skip builder-deployed HIP-3 DEXs |
| `--testnet` | off | Query Hyperliquid testnet instead of mainnet |
| `--timeout <ms>` | `15000` | Per-request timeout in milliseconds (`100` to `120000`) |
| `--changes` | off | Report changes to positions, liquidation risk, account value and selected wallet data; see [Track wallet changes](#track-wallet-changes) |
| `--watch, -w <sec>` | off | Poll and refresh every `N` seconds (`N` >= 1). Clears the screen when stdout is a terminal |
| `--version, -v` | | Print the package version |
| `--help, -h` | | Show usage |

| Environment variable | Description |
| --- | --- |
| `HYPERLIQUID_ADDRESS` | Fallback wallet address (or comma-separated addresses) when none is passed on the command line |

Exit codes: `0` on success, `2` for usage errors (missing or invalid address, unknown flag, bad flag value), `1` for request failures such as timeouts or network errors. In `--watch` mode a failed poll prints `Poll error: ...` and the next poll continues.

## Example output

Captured from public read-only Hyperliquid mainnet endpoints on 27 December 2026, around 16:08 UK, for public wallet addresses. No keys are needed for any of these commands. Values change as markets move.

### Positions and risk analytics

```bash
hyperliquid-positions 0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2 --risk
```

```
Wallet: 0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2 (mainnet) | 2026-12-27T16:08:05.446Z
Account Value: $3,873,240.10 | Notional: $1,020,928.94 | Margin Used: $105,217.96 | Withdrawable: $3,763,865.85
  By perp DEX: default $3,218,932.41 (margin $15,771.55) | xyz $654,307.69 (margin $89,446.42)

Perpetual Positions (10)
Coin        Side   Size      Entry      Mark       Notional     Unrealised PnL  ROE      Leverage   Liq Px      
----------  -----  --------  ---------  ---------  -----------  --------------  -------  ---------  ------------
xyz:GOLD    LONG   123.5367  3,640.99   3,648.05   $450,674.24  $877.88         1.95%    10x cross  -           
xyz:MU      SHORT  292.2820  765.3910   759.5100   $222,043.71  $1,666.51       7.45%    10x cross  2,809.21    
xyz:SILVER  LONG   3,236.86  42.7244    42.8185    $138,595.87  $302.90         2.19%    10x cross  -           
xyz:CL      LONG   852.0490  80.8800    81.0510    $69,060.28   $146.29         2.12%    10x cross  -           
BTC         SHORT  1.3537    49,135.00  49,940.50  $67,603.28   -$1,089.71      -32.77%  20x cross  2,396,275.33
HYPE        SHORT  447.7100  68.9944    69.7005    $31,205.83   -$316.32        -3.07%   3x cross   6,910.68    
ETH         LONG   9.7168    1,565.51   1,597.55   $15,522.59   $310.81         40.86%   20x cross  -           
xyz:SNDK    LONG   160.3330  87.6460    87.8650    $14,090.06   $37.38          2.66%    10x cross  -           
SOL         SHORT  191.7700  60.0069    60.7845    $11,655.65   -$148.12        -12.87%  10x cross  16,421.40   
XRP         LONG   594.0000  0.80372    0.80376    $477.43      $0.02           0.05%    10x cross  -           

Risk & Exposure Summary
  Margin Utilisation: 2.72% | Effective Leverage: 0.26x | Unrealised PnL: $1,787.65
  Long: $688,420.47 (6) | Short: $332,508.47 (4) | Net Exposure: $355,912.00 (34.9%)
  Nearest Liquidation: xyz:MU SHORT (269.87% buffer, tier: safe, liq: 2,809.21)
  Risk Tiers: critical=0, warning=0, moderate=0, safe=4, none=6
```

### Open orders, spot balances, and fills

```bash
hyperliquid-positions 0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2 --all
```

```
Open Orders (0)
  No open orders.

Spot Balances (6)
Coin  Total                On Hold
----  -------------------  -------
USDC  3176973.4043393098   0.0    
HYPE  25.92922038          0.0    
UBTC  1.6262014605         0.0    
UETH  6.393083272          0.0    
USOL  226.36859272         0.0    
MAX   109983196.251699999  0.0    

Vault Deposits (0)
  No active vault deposits.

Recent Fills (10)
Time (UTC)                Coin       Direction    Size   Price   Closed PnL
------------------------  ---------  -----------  -----  ------  ----------
2026-12-26T09:00:18.577Z  HYPE       Open Short   4.37   69.231  $0.00     
2026-12-26T09:00:02.273Z  HYPE       Close Short  0.16   69.225  -$0.04    
2026-12-26T08:59:28.004Z  USOL/USDC  Buy          3.472  59.993  $0.00     
2026-12-26T08:59:10.845Z  HYPE       Close Short  1.5    69.205  -$0.32    
2026-12-26T08:59:10.845Z  HYPE       Close Short  25.0   69.205  -$5.32    
2026-12-26T08:59:10.845Z  HYPE       Close Short  41.92  69.209  -$9.09    
2026-12-26T08:59:06.417Z  HYPE       Open Short   0.15   69.215  $0.00     
2026-12-26T08:58:52.491Z  SOL        Open Short   0.25   60.023  $0.00     
2026-12-26T08:58:21.198Z  SOL        Open Short   0.25   60.037  $0.00     
2026-12-26T08:58:20.119Z  SOL        Open Short   0.25   60.037  $0.00     
```

A wallet with many open orders, including HIP-3 orders and spot fills. The table lists the 25 most recent open orders; JSON contains all of them:

```bash
hyperliquid-positions 0x31dea2516beee92135b96f464eeec3cf292a13f2 --orders --fills 5
```

```
Open Orders (318)
OID           Coin       Side  Size      Limit Px  Time (UTC)              
------------  ---------  ----  --------  --------  ------------------------
643857323253  ETH        SELL  12.8525   1598.0    2026-12-27T16:08:10.068Z
643857323251  ETH        BUY   12.3655   1597.0    2026-12-27T16:08:10.068Z
643857322765  NEAR       BUY   454.7     2.1959    2026-12-27T16:08:09.918Z
643857322779  xyz:SKHX   BUY   0.077     875.79    2026-12-27T16:08:09.918Z
...
  Showing the 25 most recent of 318 open orders. Use --format json for all of them.

Recent Fills (5)
Time (UTC)                Coin       Direction    Size     Price    Closed PnL
------------------------  ---------  -----------  -------  -------  ----------
2026-12-27T16:08:00.786Z  UETH/USDC  Sell         0.0068   1597.8   $0.10     
2026-12-27T16:08:00.315Z  BTC        Close Short  0.002    49946.0  -$0.09    
2026-12-27T16:07:59.169Z  BTC        Close Short  0.002    49951.0  -$0.10    
2026-12-27T16:07:57.791Z  BTC        Close Short  0.002    49971.0  -$0.14    
2026-12-27T16:07:57.791Z  UBTC/USDC  Sell         0.00412  49971.0  $2.93     
```

### Vault deposits

The public HLP vault address, which holds deposits in other vaults:

```bash
hyperliquid-positions 0xdfc24b077bc1425ad1dea75bcb6f8158e10df303 --vaults
```

```
Wallet: 0xdfc24b077bc1425ad1dea75bcb6f8158e10df303 (mainnet) | 2026-12-27T16:08:17.648Z
Account Value: $7,835,357.95 | Notional: $0.00 | Margin Used: $477.87 | Withdrawable: $7,834,880.09

Perpetual Positions (0)
  No open perpetual positions.

Vault Deposits (7)
Vault Address                               Equity        
------------------------------------------  --------------
0x010461c14e146ac35fe42271bdc1134ee31c703a  $3,258,836.48 
0x2e3d94f0562703b25c83308a05046ddaf9a8dd14  $1,000,000.40 
0x2ed5c4484ea3ff8b57d5f2fb152a40d9f2b68308  $999,996.72   
0x31ca8395cf837de08b24da3f660e77761dfb974b  $3,021,493.46 
0x469f690213c467c39a23efacfd2816896009d7d8  $93,158,834.80
0x5e177e5e39c0f4e421f5865a6d8beed8d921cb70  $1,000,000.00 
0xb0a55f13d22f66e6d495ac98113841b2326e9540  $30,000,000.00
```

### JSON

```bash
hyperliquid-positions 0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2 --format json --spot
```

```json
{
  "address": "0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2",
  "fetchedAt": "2026-12-27T16:08:13.532Z",
  "network": "mainnet",
  "accountValue": 3873234.2891880004,
  "totalNotional": 1020936.6731779999,
  "totalMarginUsed": 105219.9463,
  "withdrawable": 3763857.79792,
  "positions": [
    {
      "coin": "xyz:GOLD",
      "side": "LONG",
      "size": 123.5367,
      "entryPx": 3640.99,
      "markPx": 3648.05,
      "positionValue": 450674.23527,
      "unrealizedPnl": 877.88312,
      "returnOnEquityPct": 1.95173464,
      "leverage": "10x cross",
      "marginUsed": 45067.423527,
      "liquidationPx": null
    }
  ],
  "dexAccounts": [
    { "dex": "", "accountValue": 3218923.676016, "totalNotional": 126475.43708, "totalMarginUsed": 15773.822691, "withdrawable": 3198993.308357 },
    { "dex": "xyz", "accountValue": 654310.613172, "totalNotional": 894461.236098, "totalMarginUsed": 89446.123609, "withdrawable": 564864.489563 }
  ],
  "spotBalances": [
    { "coin": "USDC", "token": 0, "total": "3176973.4043393098", "hold": "0.0", "entryNtl": "0.0" },
    { "coin": "USOL", "token": 254, "total": "226.36859272", "hold": "0.0", "entryNtl": "13605.18216738" }
  ]
}
```

The positions and spot balances arrays are shortened here. With one wallet, JSON is the snapshot object. With several wallets it is an array of snapshots. With `--risk`, one wallet returns `{ "snapshot": ..., "risk": ... }` and several wallets return `{ "snapshots": [...], "portfolio": ... }`.

### CSV

Without `--risk`, CSV has one row per position:

```bash
hyperliquid-positions 0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2 --format csv
```

```
address,network,fetched_at,coin,side,size,entry_px,mark_px,position_value,unrealized_pnl,roe_pct,leverage,margin_used,liquidation_px
```

With `--risk`, CSV has one risk summary row per wallet:

```bash
hyperliquid-positions 0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2 0x31dea2516beee92135b96f464eeec3cf292a13f2 --risk --format csv
```

```
address,network,account_value,total_notional,total_margin_used,margin_utilisation_pct,effective_leverage,long_notional,short_notional,net_exposure_usd,net_exposure_pct,gross_unrealized_pnl,position_count,nearest_liq_coin,nearest_liq_distance_pct,nearest_liq_tier
0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2,mainnet,3873234.29,1020936.67,105219.95,2.7166,0.2636,688421.43,332515.25,355906.18,34.8608,1781.83,10,xyz:MU,269.8711,safe
0x31dea2516beee92135b96f464eeec3cf292a13f2,mainnet,8846742.21,2808197.68,234490.99,2.6506,0.3174,1483736.14,1324461.54,159274.60,5.6718,105302.91,21,xyz:SOXL,5.4941,warning
```

### Invalid address

```bash
hyperliquid-positions 0x123
```

```
Error: Invalid Hyperliquid wallet address: "0x123". Expected 0x followed by 40 hex characters.
```

## Output fields

| Field | Meaning |
| --- | --- |
| Account Value | Sum of `marginSummary.accountValue` across the default perp DEX and every HIP-3 DEX |
| Notional | Sum of `marginSummary.totalNtlPos` across those DEXs |
| Margin Used | Sum of `marginSummary.totalMarginUsed` across those DEXs |
| Withdrawable | Sum of `withdrawable` across those DEXs |
| By perp DEX | Per-DEX account value and margin used, shown when the wallet has equity or positions on a HIP-3 DEX |
| Coin | Hyperliquid coin name: `BTC` for default perps, `xyz:GOLD` for HIP-3 perps (`dex:coin`). Spot pairs appear as `BASE/QUOTE` in tables |
| Mark | Current mid price for the coin. HIP-3 mids are read per DEX. `-` if no mid is available |
| Liq Px | Liquidation price reported by Hyperliquid, or `-` when none is reported |
| ROE | `returnOnEquity` from Hyperliquid, as a percentage |
| Margin Utilisation | Margin used divided by account value, as a percentage |
| Effective Leverage | Total notional divided by account value |
| Net Exposure | Long notional minus short notional; the percentage is relative to gross long plus short notional |
| Liquidation buffer | Distance from the reference price (mid, or entry if no mid) to the liquidation price, as a percentage of the reference price |

Liquidation buffer tiers: `critical` below 5%, `warning` below 15%, `moderate` below 30%, `safe` at 30% or more, and `none` when no liquidation price is reported.

## Account history

Read the previous seven days of fills and funding payments:

```bash
hyperliquid-positions 0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2 --history 7d
```

Filter markets and export individual events for a fixed time range:

```bash
hyperliquid-positions 0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2 --since 2026-12-01 --until 2026-12-08 --coin BTC,xyz:GOLD,USOL/USDC --events --format csv > events.csv
```

Both ends of the range are inclusive. `--since` and `--until` accept a UTC date (`YYYY-MM-DD`, meaning 00:00 UTC at the start of that date), an ISO 8601 timestamp with `Z` or an offset, or Unix milliseconds. `--history` can be combined with `--until` to count backwards from that time. History mode also supports multiple wallets, `--no-hip3`, `--testnet` and `--timeout`; it is a separate report and cannot be combined with snapshot options or `--watch`.

The table shows each market's fill count, volume, size-weighted average buy and sell prices, closed PnL and net funding, followed by daily summaries for the default perp DEX. Positive funding means the wallet received funding. Combined values are closed PnL as reported by Hyperliquid plus net funding. Spot and HIP-3 markets are reported separately because they can use different currencies. JSON contains all summaries and individual events. CSV contains one summary row per market, or one row per event with `--events`.

The tool follows Hyperliquid's overlapping page boundaries and removes duplicate records. If the page limit is reached, it returns the retrieved data with a warning, sets `complete` to `false` in JSON and CSV, and exits successfully. Increase `--max-pages` or choose a shorter range to retrieve the rest. Pages start at the earliest time, so a truncated report contains the earlier part of the range. Hyperliquid only provides the 10,000 most recent fills for a wallet.

## Order history and executions

```bash
hyperliquid-positions order-history 0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2
hyperliquid-positions order-history 0xWalletA 0xWalletB --coin BTC,ETH --status cancelled,rejected --format csv > orders.csv
hyperliquid-positions order-history 0xWalletA --partial --since 2026-12-01 --format json
```

The `order-history` command reads up to 2,000 recent order status changes per wallet through [`@siebly/hyperliquid-api`](https://docs.siebly.com/hyperliquid/) and keeps the latest state of each order. It matches those orders to up to 2,000 recent fills by market and order ID. Each report includes the original Hyperliquid status, time between order creation and the latest status change, average execution price, maker and taker quantities, closed PnL and summaries by market. Warnings identify limited responses and orders whose available fills do not account for the full executed size.

`priceDifferenceBps` compares the average fill price with the order's limit price. A positive value means the buy filled above that price or the sell filled below it. Execution totals and closed PnL include only the fills returned by the API. JSON and CSV export every matching order; tables show up to 50 orders per wallet. Run `hyperliquid-positions order-history --help` for all filters.

```typescript
import { fetchWalletOrderHistory } from 'hyperliquid-positions-cli/order-history';

const reports = await fetchWalletOrderHistory(['0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2'], {
  coins: ['BTC', 'ETH'],
  statuses: ['filled', 'cancelled'],
});
```

See the [Hyperliquid Order History API guide](https://docs.siebly.com/hyperliquid/guides/hyperliquid-order-history-api.html) for individual order lookups and local archives.


## Liquidation history

Read a wallet's liquidations over the last 30 days, or export them for several wallets:

```bash
hyperliquid-positions 0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2 --liquidations --history 30d
hyperliquid-positions 0xWalletA 0xWalletB --liquidations --since 2026-12-01 --coin BTC,ETH --format csv > liquidations.csv
```

The report reads the public account ledger and trade fills through [`@siebly/hyperliquid-api`](https://docs.siebly.com/hyperliquid/). It supports the same time ranges, market filters, `--no-hip3`, `--max-pages`, testnet and timeout options as account history. Fills show the execution price, mark price, liquidation method (`market` or `backstop`) and closed PnL. By default, the report includes only fills where the requested wallet was liquidated, plus fills for which Hyperliquid does not identify the liquidated user (shown as `unknown`). Add `--include-counterparty` to see fills where the wallet traded against another user's liquidation.

Ledger entries and fills are separate records because both sources can describe the same liquidation. Do not add their values together. A ledger entry's notional value covers the whole entry, even when a market filter hides some of its positions. Summary tables and JSON market summaries include only the requested wallet's liquidated fills. The table displays the latest 50 entries of each type; JSON and CSV include every retrieved entry.

```typescript
import { fetchLiquidationHistory } from 'hyperliquid-positions-cli';

const report = await fetchLiquidationHistory('0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2', {
  startTime: Date.now() - 30 * 24 * 60 * 60 * 1000,
  coins: ['BTC', 'ETH'],
});
console.log(report.fills, report.ledger, report.markets);
```

For more Hyperliquid integrations, see [Siebly](https://siebly.io/) and [Siebly's exchange SDK catalogue](https://siebly.com/).

## Filter and sort current positions

```sh
hyperliquid-positions 0x0000000000000000000000000000000000000001 --coin BTC,ETH --side long
hyperliquid-positions 0x0000000000000000000000000000000000000001 --coin 'xyz:*' --min-value 100 --format json
hyperliquid-positions 0x0000000000000000000000000000000000000001 --sort liquidation-distance --limit 3 --format csv
```

These options change only the displayed current positions. `--limit` applies separately to each wallet. Use a DEX name followed by `:*` to select every position on that HIP-3 DEX. Account totals, other requested account data and `--risk` analytics still cover the whole account. Filters also apply during `--watch`.

`notional`, `pnl`, `roe` and `margin` sort from highest to lowest. `liquidation-distance` shows the positions closest to liquidation first, followed by positions without a liquidation price.

Library users can call `filterWalletPositions(snapshot, { coins: ['BTC'], side: 'LONG', limit: 3 })`. It returns a new snapshot and leaves the original unchanged.

## Calculate hypothetical price scenarios

```sh
hyperliquid-positions 0x0000000000000000000000000000000000000001 --scenario=-10,-5,0,5,10
hyperliquid-positions 0x0000000000000000000000000000000000000001 --coin BTC,'xyz:*' --scenario=-20,20 --format csv
```

Apply up to 20 hypothetical percentage changes to each selected perpetual position, with position sizes held constant. The report shows the change in profit or loss for long and short positions and whether each scenario reaches the currently reported liquidation price. Totals are grouped by wallet and DEX. Filters such as `--coin`, `--side`, `--min-value` and `--limit` select the positions included in this report.

The current price is derived from the position value divided by its size, falling back to the available market price if needed. Calculations exclude trading costs and funding and do not predict changes to liquidation prices. This mode is read-only and supports tables, JSON, CSV and `--watch`.

Library users can call `calculatePositionScenarios(snapshot, [-10, 10])`, also available from `hyperliquid-positions-cli/scenarios`. See the [Hyperliquid SDK documentation](https://docs.siebly.com/hyperliquid/) and [Siebly](https://siebly.io/).

## Compare positions across wallets

Compare every wallet with the first address, which is the reference wallet:

```bash
hyperliquid-positions 0xWalletA 0xWalletB 0xWalletC --compare
hyperliquid-positions 0xWalletA 0xWalletB --compare --coin BTC,ETH,'xyz:*' --format csv > comparison.csv
hyperliquid-positions 0xWalletA 0xWalletB --compare --format json
```

Each market is classified as `same-side`, `opposite-side`, `reference-only` or `other-only`. HIP-3 markets remain separate from default DEX markets. Signed sizes are positive for long positions and negative for short positions; the size difference is the other wallet's signed size minus the reference wallet's signed size.

Market overlap is the number of shared markets divided by the number of markets held by either wallet. Directional similarity compares the weight of each position within the selected positions of its wallet, counting only positions on the same side. It ranges from 0% to 100%, allowing wallets with different account sizes to be compared. Metrics are unavailable when there is no data to calculate them.

Analyse saved snapshots without network access. `--from-file` accepts single-wallet and multi-wallet JSON exports, including `--risk` exports, and can be repeated:

```bash
hyperliquid-positions 0xWalletA 0xWalletB --format json > wallets.json
hyperliquid-positions --compare --from-file wallets.json
hyperliquid-positions --scenario=-10,10 --from-file wallets.json --format json
```

Comparison requires at least two different wallets on the same network. Use the same HIP-3 settings when collecting snapshots. Saved snapshots may have different timestamps, which are shown in the report. Wallets saved with filters contain only the positions included in that export. Filters supplied with `--compare` apply separately to each wallet before comparison.

```typescript
import { compareWalletPositions, loadSavedWalletSnapshots } from 'hyperliquid-positions-cli/compare';

const reports = compareWalletPositions(loadSavedWalletSnapshots(['wallets.json']));
console.log(reports);
```

## Track wallet changes

Use `--changes` to report only changes between wallet snapshots. Positions and their leverage, liquidation alerts and account value are always tracked. Add `--orders`, `--spot` and `--vaults` to include those records.

```sh
npx hyperliquid-positions-cli 0x093ed25153a6f25dffa8d500407a1fa04af860a3 --changes --state wallets.json --orders --spot --vaults --record changes.jsonl

hyperliquid-positions 0x093ed25153a6f25dffa8d500407a1fa04af860a3 --changes --watch 30 --liquidation-alert 5 --format json
```

| Flag | Description |
| --- | --- |
| `--changes` | Show changes instead of full snapshots |
| `--state <file>` | Keep the baseline between runs, suitable for scheduled jobs |
| `--record <file>` | Append changes to a JSON Lines file |
| `--liquidation-alert <pct>` | Alert when a position enters this percentage distance from liquidation (default: 10) |
| `--account-change <pct>` | Report account value changes of at least this percentage from the last reported value (default: 5) |

The first run saves a baseline. Subsequent runs report opened, increased, reduced, reversed and closed positions, leverage changes, liquidation threshold crossings, orders, spot balances, vault equity and significant account value changes. An order that is no longer open may have been filled or cancelled; check account history to distinguish these cases.

Table, JSON and CSV output are supported. Watched JSON output contains one report per line, and watched CSV output has a single header. If a request fails, the previous state remains unchanged. Use separate state files for different wallets, networks or data options.

The library exports the same functionality:

```ts
import { createWalletChangeTracker } from 'hyperliquid-positions-cli';

const tracker = createWalletChangeTracker(
  [process.env.HYPERLIQUID_ADDRESS ?? ''],
  { stateFile: 'wallets.json', includeOrders: true, includeSpot: true },
);
const report = await tracker.poll();
console.log(report.changes);
```

`diffWalletSnapshots()` compares two existing snapshots without network access. State files contain wallet addresses and account data and are created with owner-only permissions.

## HIP-3, spot, and coin names

- **HIP-3 positions.** Hyperliquid keeps positions on each builder-deployed perp DEX separately, so a plain account query only returns default DEX positions. This tool lists the HIP-3 DEXs (`perpDexs`) and reads each one, so positions such as `xyz:GOLD` and their open orders are included by default. Account totals add up the default DEX and all HIP-3 DEXs. Use `--no-hip3` (or `includeHip3: false` in the library) to read only the default DEX, which is faster, especially on testnet where there are many HIP-3 DEXs.
- **Spot balances.** `--spot` lists every spot balance whose total is not zero, including negative totals, which can occur under portfolio margin.
- **Spot pairs in orders and fills.** Hyperliquid names most spot pairs by index, such as `@156`. Tables show the pair name (`USOL/USDC`) instead. JSON and CSV keep the original coin value, and JSON adds `spotPairNames` mapping each index to its pair name when orders or fills are requested.
- **Unified accounts and portfolio margin.** For these account modes the perp account value does not include the whole spot balance. Check `--spot` as well when you need the full picture.

## Library usage

```ts
import { fetchWalletSnapshot, fetchWalletSnapshots } from 'hyperliquid-positions-cli';
import {
  aggregatePortfolioRisk,
  rankPositions,
  summariseWalletRisk,
} from 'hyperliquid-positions-cli/analytics';

const snapshot = await fetchWalletSnapshot('0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2', {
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

// Batch query multiple wallets sharing market metadata and mid price requests
const batch = await fetchWalletSnapshots([
  '0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2',
]);
const portfolio = aggregatePortfolioRisk(batch);
console.log(portfolio.totalAccountValue, portfolio.topCoinsByNotional.slice(0, 5));
```

### Account history library

```ts
import { fetchAccountHistory } from 'hyperliquid-positions-cli/history';
import { formatAccountHistoryCsv } from 'hyperliquid-positions-cli';

const history = await fetchAccountHistory('0x7b7f72a28fe109fa703eeed7984f2a8a68fedee2', {
  startTime: Date.parse('2026-12-01T00:00:00Z'),
  endTime: Date.parse('2026-12-08T00:00:00Z'),
  coins: ['BTC', 'ETH'],
  maxPages: 20,
});

console.log(history.markets, history.defaultPerpDaily, history.complete);
const csv = formatAccountHistoryCsv([history], { events: true });
```

`fetchAccountHistory` accepts the same public address and defaults to the previous seven days, with the same `testnet`, `timeoutMs` and `includeHip3` options as wallet snapshots. See the [Hyperliquid SDK documentation](https://docs.siebly.com/hyperliquid/) for the underlying `getUserFillsByTime` and `getUserFundingHistory` methods. You can also pass an existing SDK `RestClient` as `client`.

### Library options

`fetchWalletSnapshot(address, options)` and `fetchWalletSnapshots(addresses, options)` accept:

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `testnet` | `boolean` | `false` | Query testnet |
| `includeOrders` | `boolean` | `false` | Add `openOrders`, newest first |
| `includeSpot` | `boolean` | `false` | Add `spotBalances` with non-zero totals |
| `includeVaults` | `boolean` | `false` | Add `vaultDeposits` with equity above zero |
| `fillsLimit` | `number` | | Add `recentFills` with this many fills (`1` to `500`) |
| `timeoutMs` | `number` | `15000` | Per-request timeout (`100` to `120000`) |
| `includeHip3` | `boolean` | `true` | Include HIP-3 DEX positions, orders, and account totals |

Other exports include the formatters (`formatSnapshotTable`, `formatSnapshotsCsv`, `formatRiskSummaryTable`, `formatPortfolioRiskTable`, `formatRiskSummaryCsv`), validation helpers (`isValidEvmAddress`, `normalizeAddress`, `dedupeAddresses`), and the analytics functions `computeLiquidationBuffer`, `rankPositions`, `summariseWalletRisk`, and `aggregatePortfolioRisk`. The package is ESM only.

## Verification

Run the typecheck, deterministic unit tests, and zero-key live mainnet smoke suite:

```bash
npm run typecheck
npm test
npm run smoke
```

## Troubleshooting and FAQ

| Symptom | Fix |
| --- | --- |
| `Invalid Hyperliquid wallet address` | Addresses are `0x` followed by 40 hex characters. ENS names and truncated addresses are not accepted |
| `No wallet address provided` | Pass an address, or set `HYPERLIQUID_ADDRESS` |
| `Unknown flag: --xyz` | Check the flag reference above. Flags are case-sensitive |
| `fillsLimit must be an integer between 1 and 500` | `--fills` needs a whole number from 1 to 500 |
| `timeoutMs must be between 100 and 120000` | `--timeout` is in milliseconds, for example `--timeout 30000` |
| `... timed out after 15000ms` | A request took longer than the timeout. Retry, or raise `--timeout` |
| A HIP-3 position is missing | Make sure `--no-hip3` is not set. HIP-3 coins are shown as `dex:coin`, for example `xyz:TSLA` |
| Queries on testnet are slow | Testnet lists many HIP-3 DEXs. Add `--no-hip3` if you only need default DEX positions |
| Account value looks lower than expected | Account totals cover perp DEX accounts. Spot holdings are listed separately with `--spot`, which matters for unified accounts and portfolio margin |
| `Liq Px` shows `-` | Hyperliquid did not report a liquidation price for that position, so its tier is `none` |
| Only 25 open orders are listed | Tables show the 25 most recent open orders. Use `--format json` for the full list |
| CSV has no orders, spot, or fills | CSV exports positions, or risk summaries with `--risk`. Use `--format json` for the other sections |
| `ERR_REQUIRE_ESM` | The package is ESM only. Use `import`, or `await import('hyperliquid-positions-cli')` from CommonJS |

**Does it need an API key or wallet?** No. It only reads public account state by address.

**Can it place orders?** No. It is strictly read-only.

**Does it work for vault addresses?** Yes. Pass the vault address like any other wallet address.

## Security and API key best practices

- Reading positions by address uses public read-only endpoints and needs no API keys, private keys, or signatures. This CLI never asks for, stores, or transmits keys.
- If you extend it with authenticated trading or account management using Siebly SDKs, test on testnet first (`--testnet`).
- On Hyperliquid, use a dedicated approved **API wallet** (agent wallet) rather than your main wallet private key, and keep keys in environment variables or a secrets manager, never in source control.
- Grant only the **minimum permissions** needed for the required capabilities, and never grant **withdrawal permission** to a key or wallet used by a bot or monitoring tool.
- On centralised exchanges, always apply **strict IP whitelists** to API keys and give them only the minimum permissions needed.

See [SECURITY.md](./SECURITY.md) for reporting issues.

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
