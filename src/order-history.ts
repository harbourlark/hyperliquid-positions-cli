import type { HistoricalOrder, OrderState, RestClient, SpotMeta, UserFill } from '@siebly/hyperliquid-api';
import { getHyperliquidRestClient } from './clients.js';
import { parseHistoryTime } from './history.js';
import { dedupeAddresses, validateTimeoutMs, withTimeout } from './validation.js';

export type WalletOrderHistoryClient = Pick<RestClient, 'getOrderHistory' | 'getUserFills' | 'getSpotMetadata'>;

export interface WalletOrderHistoryOptions {
  testnet?: boolean;
  coins?: string[];
  statuses?: string[];
  side?: 'buy' | 'sell';
  since?: number;
  until?: number;
  partialOnly?: boolean;
  includeHip3?: boolean;
  timeoutMs?: number;
  client?: WalletOrderHistoryClient;
}

export interface WalletHistoricalOrder {
  address: string;
  orderId: number;
  clientOrderId: string | null;
  coin: string;
  market: string;
  side: 'buy' | 'sell';
  orderType: string;
  status: OrderState;
  state: string;
  createdAt: string;
  updatedAt: string;
  lifetimeMs: number;
  limitPrice: number;
  triggerPrice: number | null;
  reduceOnly: boolean;
  originalSize: number;
  remainingSize: number;
  filledSize: number;
  fillCount: number;
  recordedFillSize: number;
  averageFillPrice: number | null;
  executedNotional: number;
  priceDifferenceBps: number | null;
  makerSize: number;
  takerSize: number;
  closedPnl: number;
}

export interface WalletOrderHistorySummary {
  orders: number;
  open: number;
  filled: number;
  cancelled: number;
  rejected: number;
  other: number;
  partial: number;
  executedNotional: number;
  makerSize: number;
  takerSize: number;
  closedPnl: number;
  weightedPriceDifferenceBps: number | null;
}

export interface WalletOrderMarketSummary extends WalletOrderHistorySummary {
  coin: string;
  market: string;
}

export interface WalletOrderHistory {
  address: string;
  network: 'mainnet' | 'testnet';
  orders: WalletHistoricalOrder[];
  summary: WalletOrderHistorySummary;
  markets: WalletOrderMarketSummary[];
  warnings: string[];
}

export function orderStateGroup(status: OrderState): string {
  const value = status.toLowerCase();
  if (value.endsWith('canceled') || status === 'scheduledCancel') return 'cancelled';
  if (value.endsWith('rejected')) return 'rejected';
  return status;
}

function num(value: string, field: string): number {
  const n = Number(value);
  if (value.trim() === '' || !Number.isFinite(n)) throw new Error('Invalid numeric value for ' + field + ': ' + value);
  return n;
}

export function summariseWalletOrders(orders: readonly WalletHistoricalOrder[]): WalletOrderHistorySummary {
  const count = (state: string) => orders.filter((o) => o.state === state).length;
  let weighted = 0;
  let weight = 0;
  for (const o of orders) {
    if (o.priceDifferenceBps !== null) {
      const base = o.limitPrice * o.recordedFillSize;
      if (base > 0) {
        weighted += o.priceDifferenceBps * base;
        weight += base;
      }
    }
  }
  const sum = (key: 'executedNotional' | 'makerSize' | 'takerSize' | 'closedPnl') =>
    orders.reduce((total, order) => total + order[key], 0);
  return {
    orders: orders.length,
    open: count('open'),
    filled: count('filled'),
    cancelled: count('cancelled'),
    rejected: count('rejected'),
    other: orders.filter((o) => !['open', 'filled', 'cancelled', 'rejected'].includes(o.state)).length,
    partial: orders.filter(isPartial).length,
    executedNotional: sum('executedNotional'),
    makerSize: sum('makerSize'),
    takerSize: sum('takerSize'),
    closedPnl: sum('closedPnl'),
    weightedPriceDifferenceBps: weight > 0 ? weighted / weight : null,
  };
}

function isPartial(order: Pick<WalletHistoricalOrder, 'state' | 'filledSize' | 'recordedFillSize'>): boolean {
  return order.state !== 'filled' && (order.filledSize > 0 || order.recordedFillSize > 0);
}

export function analyseWalletOrders(
  address: string,
  history: readonly HistoricalOrder[],
  fills: readonly UserFill[],
  options: WalletOrderHistoryOptions = {},
  spotNames: Readonly<Record<string, string>> = {},
): WalletOrderHistory {
  const latest = new Map<number, HistoricalOrder>();
  for (const entry of history) {
    const previous = latest.get(entry.order.oid);
    if (!previous || entry.statusTimestamp > previous.statusTimestamp) latest.set(entry.order.oid, entry);
  }
  const fillMap = new Map<string, UserFill[]>();
  const seenFills = new Set<string>();
  for (const fill of fills) {
    const key = fill.coin + ':' + fill.oid;
    const id = key + ':' + fill.time + ':' + fill.tid;
    if (seenFills.has(id)) continue;
    seenFills.add(id);
    const list = fillMap.get(key);
    if (list) list.push(fill);
    else fillMap.set(key, [fill]);
  }
  const coins = new Set((options.coins ?? []).map((c) => c.toLowerCase()));
  const statuses = new Set((options.statuses ?? []).map((s) => s.toLowerCase() === 'canceled' ? 'cancelled' : s.toLowerCase()));
  const orders: WalletHistoricalOrder[] = [];
  for (const { order, status, statusTimestamp } of latest.values()) {
    const market = spotNames[order.coin] ?? order.coin;
    const state = orderStateGroup(status);
    const side = order.side === 'B' ? 'buy' : 'sell';
    if (coins.size && !coins.has(order.coin.toLowerCase()) && !coins.has(market.toLowerCase())) continue;
    if (options.includeHip3 === false && order.coin.includes(':')) continue;
    if (statuses.size && !statuses.has(state.toLowerCase()) && !statuses.has(status.toLowerCase())) continue;
    if (options.side && options.side !== side) continue;
    if (options.since !== undefined && statusTimestamp < options.since) continue;
    if (options.until !== undefined && statusTimestamp > options.until) continue;

    const originalSize = num(order.origSz, 'origSz');
    const remainingSize = num(order.sz, 'sz');
    const limitPrice = num(order.limitPx, 'limitPx');
    const matched = fillMap.get(order.coin + ':' + order.oid) ?? [];
    let recordedFillSize = 0;
    let executedNotional = 0;
    let makerSize = 0;
    let takerSize = 0;
    let closedPnl = 0;
    for (const fill of matched) {
      const size = num(fill.sz, 'fill.sz');
      recordedFillSize += size;
      executedNotional += size * num(fill.px, 'fill.px');
      if (fill.crossed) takerSize += size;
      else makerSize += size;
      closedPnl += num(fill.closedPnl, 'closedPnl');
    }
    const averageFillPrice = recordedFillSize > 0 ? executedNotional / recordedFillSize : null;
    const derived = status === 'filled'
      ? Math.max(originalSize, recordedFillSize)
      : Math.max(0, originalSize - remainingSize, recordedFillSize);
    const priceDifferenceBps = averageFillPrice !== null && limitPrice > 0
      ? ((averageFillPrice - limitPrice) / limitPrice) * 10000 * (side === 'buy' ? 1 : -1)
      : null;
    const row: WalletHistoricalOrder = {
      address,
      orderId: order.oid,
      clientOrderId: order.cloid ?? null,
      coin: order.coin,
      market,
      side,
      orderType: order.orderType,
      status,
      state,
      createdAt: new Date(order.timestamp).toISOString(),
      updatedAt: new Date(statusTimestamp).toISOString(),
      lifetimeMs: Math.max(0, statusTimestamp - order.timestamp),
      limitPrice,
      triggerPrice: order.isTrigger ? num(order.triggerPx, 'triggerPx') : null,
      reduceOnly: order.reduceOnly,
      originalSize,
      remainingSize,
      filledSize: derived,
      fillCount: matched.length,
      recordedFillSize,
      averageFillPrice,
      executedNotional,
      priceDifferenceBps,
      makerSize,
      takerSize,
      closedPnl,
    };
    if (options.partialOnly && !isPartial(row)) continue;
    orders.push(row);
  }
  orders.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || b.orderId - a.orderId);
  const groups = new Map<string, WalletHistoricalOrder[]>();
  for (const order of orders) {
    const group = groups.get(order.coin);
    if (group) group.push(order);
    else groups.set(order.coin, [order]);
  }
  const warnings: string[] = [];
  if (history.length >= 2000) warnings.push('Hyperliquid returned 2,000 order status changes; older order history may be unavailable.');
  if (fills.length >= 2000) warnings.push('Hyperliquid returned 2,000 recent fills; execution figures may omit older fills.');
  const missing = orders.filter((o) => o.filledSize > 0 && o.recordedFillSize + 1e-8 < o.filledSize).length;
  if (missing) warnings.push(missing + ' order(s) have fewer recorded fills than their executed size; available execution figures cover only recent fills.');
  return {
    address,
    network: options.testnet ? 'testnet' : 'mainnet',
    orders,
    summary: summariseWalletOrders(orders),
    markets: [...groups].map(([coin, group]) => ({
      coin,
      market: group[0]!.market,
      ...summariseWalletOrders(group),
    })),
    warnings,
  };
}

export async function fetchWalletOrderHistory(
  addresses: string | readonly string[],
  options: WalletOrderHistoryOptions = {},
): Promise<WalletOrderHistory[]> {
  const wallets = dedupeAddresses(typeof addresses === 'string' ? [addresses] : addresses)
    .map((address) => address.toLowerCase());
  if (!wallets.length) throw new Error('At least one wallet address is required.');
  if (options.side !== undefined && options.side !== 'buy' && options.side !== 'sell') {
    throw new Error('side must be buy or sell.');
  }
  for (const value of [options.since, options.until]) {
    if (value !== undefined && (!Number.isFinite(value) || value < 0)) throw new Error('Time filters must be non-negative Unix timestamps in milliseconds.');
  }
  if (options.since !== undefined && options.until !== undefined && options.since > options.until) {
    throw new Error('since must not be after until.');
  }
  const timeout = validateTimeoutMs(options.timeoutMs);
  const client = options.client ?? getHyperliquidRestClient(Boolean(options.testnet));
  const results: WalletOrderHistory[] = [];
  let spot: Record<string, string> | undefined;
  for (const address of wallets) {
    const history = await withTimeout(client.getOrderHistory({ user: address }), timeout, 'Order history');
    const fills = await withTimeout(client.getUserFills({ user: address }), timeout, 'Account fills');
    if (!spot && history.some(({ order }) => order.coin.startsWith('@'))) {
      const meta: SpotMeta = await withTimeout(client.getSpotMetadata(), timeout, 'Spot metadata');
      const tokens = new Map(meta.tokens.map((token) => [token.index, token.name]));
      spot = {};
      for (const pair of meta.universe) {
        const base = tokens.get(pair.tokens[0]);
        const quote = tokens.get(pair.tokens[1]);
        if (base && quote) spot[pair.name] = base + '/' + quote;
      }
    }
    results.push(analyseWalletOrders(address, history, fills, options, spot ?? {}));
  }
  return results;
}

export function formatWalletOrderHistory(reports: readonly WalletOrderHistory[], format: 'table' | 'json' | 'csv'): string {
  if (format === 'json') return JSON.stringify(reports.length === 1 ? reports[0] : reports, null, 2);
  const rows = reports.flatMap((report) => report.orders);
  const columns: (keyof WalletHistoricalOrder)[] = [
    'address', 'orderId', 'clientOrderId', 'coin', 'market', 'side', 'orderType',
    'status', 'state', 'createdAt', 'updatedAt', 'lifetimeMs', 'limitPrice',
    'triggerPrice', 'reduceOnly', 'originalSize', 'remainingSize', 'filledSize',
    'fillCount', 'recordedFillSize', 'averageFillPrice', 'executedNotional',
    'priceDifferenceBps', 'makerSize', 'takerSize', 'closedPnl',
  ];
  if (format === 'csv') {
    const escape = (value: unknown): string => {
      let text = value == null ? '' : String(value);
      if (typeof value === 'string' && /^[=+\-\t\r@]/.test(text) && !/^@\d+$/.test(text)) text = "'" + text;
      return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
    };
    return [columns.join(','), ...rows.map((row) => columns.map((key) => escape(row[key])).join(','))].join('\n');
  }
  const round = (value: number | null) => value === null ? '-' : String(Number(value.toFixed(6)));
  return reports.map((report) => {
    const s = report.summary;
    const lines = [
      'Wallet ' + report.address + ' (' + report.network + ')',
      s.orders + ' orders: ' + s.open + ' open, ' + s.filled + ' filled, ' + s.cancelled +
        ' cancelled, ' + s.rejected + ' rejected, ' + s.other + ' other; ' + s.partial + ' partially filled',
    ];
    const table = [
      ['Order', 'Market', 'Side', 'Status', 'Filled', 'Remaining', 'Avg fill', 'Diff bps', 'Updated'],
      ...report.orders.slice(0, 50).map((o) => [
        String(o.orderId), o.market, o.side, o.status, round(o.filledSize), round(o.remainingSize),
        round(o.averageFillPrice), round(o.priceDifferenceBps), o.updatedAt,
      ]),
    ];
    const widths = table[0]!.map((_, i) => Math.max(...table.map((row) => row[i]!.length)));
    for (const row of table) lines.push(row.map((cell, i) => cell.padEnd(widths[i]!)).join('  ').trimEnd());
    if (report.orders.length > 50) lines.push('Showing 50 of ' + report.orders.length + ' orders. Use --format json or csv for all orders.');
    if (report.markets.length) {
      lines.push('', 'Markets:');
      for (const m of report.markets) {
        lines.push(m.market + ': ' + m.orders + ' orders, recorded notional ' + round(m.executedNotional) +
          ', maker size ' + round(m.makerSize) + ', taker size ' + round(m.takerSize) + ', closed PnL ' + round(m.closedPnl));
      }
    }
    for (const warning of report.warnings) lines.push('Warning: ' + warning);
    return lines.join('\n');
  }).join('\n\n');
}

export const orderHistoryHelp = `Usage: hyperliquid-positions order-history <0xAddress> [0xAddress2 ...] [options]

  --coin <markets>       Filter by market names or HIP-3 markets (comma-separated)
  --status <statuses>    open, filled, cancelled, rejected or exact Hyperliquid statuses
  --side <buy|sell>      Filter by order side
  --since <time>         Earliest status change (UTC date, ISO timestamp or Unix ms)
  --until <time>         Latest status change, inclusive
  --partial              Show only partially filled orders
  --no-hip3              Exclude HIP-3 markets
  --testnet              Use Hyperliquid Testnet
  --timeout <ms>         Timeout per request (default: 15000)
  --format, -f <format>  table | json | csv (default: table)
  --help, -h             Show this help

Multiple wallets can also be supplied as a comma-separated list.
HYPERLIQUID_ADDRESS is used when no wallet address is passed.`;

export class OrderHistoryUsageError extends Error {}

export function parseOrderHistoryArgs(argv: readonly string[]): {
  addresses: string[];
  options: WalletOrderHistoryOptions;
  format: 'table' | 'json' | 'csv';
  help: boolean;
} {
  const addresses: string[] = [];
  const options: WalletOrderHistoryOptions = {};
  let format: 'table' | 'json' | 'csv' = 'table';
  let help = false;
  const seen = new Set<string>();
  try {
    for (let i = 0; i < argv.length; i++) {
      const raw = argv[i]!;
      if (!raw.startsWith('-')) {
        addresses.push(...raw.split(','));
        continue;
      }
      const eq = raw.startsWith('--') ? raw.indexOf('=') : -1;
      let flag = eq > 0 ? raw.slice(0, eq) : raw;
      if (flag === '-f') flag = '--format';
      if (seen.has(flag) && flag !== '--coin') throw new Error(flag + ' can only be specified once.');
      seen.add(flag);
      if (['--partial', '--no-hip3', '--testnet', '--help', '-h'].includes(flag)) {
        if (eq >= 0) throw new Error(flag + ' does not take a value.');
        if (flag === '--partial') options.partialOnly = true;
        if (flag === '--no-hip3') options.includeHip3 = false;
        if (flag === '--testnet') options.testnet = true;
        if (flag === '--help' || flag === '-h') help = true;
        continue;
      }
      if (!['--coin', '--status', '--side', '--since', '--until', '--timeout', '--format'].includes(flag)) {
        throw new Error('Unknown order-history option: ' + flag);
      }
      const value = eq >= 0 ? raw.slice(eq + 1) : argv[++i];
      if (value === undefined || value === '' || value.startsWith('--')) throw new Error(flag + ' requires a value.');
      const list = () => {
        const parts = value.split(',').map((p) => p.trim());
        if (parts.some((p) => !p)) throw new Error(flag + ' contains an empty value.');
        return parts;
      };
      if (flag === '--coin') options.coins = [...(options.coins ?? []), ...list()];
      else if (flag === '--status') options.statuses = list();
      else if (flag === '--side') {
        if (value !== 'buy' && value !== 'sell') throw new Error('--side must be buy or sell.');
        options.side = value;
      } else if (flag === '--since') options.since = parseHistoryTime(value);
      else if (flag === '--until') options.until = parseHistoryTime(value);
      else if (flag === '--timeout') options.timeoutMs = validateTimeoutMs(Number(value));
      else if (flag === '--format') {
        if (value !== 'table' && value !== 'json' && value !== 'csv') throw new Error('--format must be table, json or csv.');
        format = value;
      }
    }
    if (!help) {
      if (!addresses.length && process.env.HYPERLIQUID_ADDRESS) addresses.push(...process.env.HYPERLIQUID_ADDRESS.split(','));
      if (!addresses.length) throw new Error('Pass at least one wallet address or set HYPERLIQUID_ADDRESS.');
      const unique = [...new Set(dedupeAddresses(addresses).map((a) => a.toLowerCase()))];
      addresses.splice(0, addresses.length, ...unique);
      if (options.since !== undefined && options.until !== undefined && options.since > options.until) {
        throw new Error('--since must not be after --until.');
      }
    }
  } catch (error) {
    throw new OrderHistoryUsageError(error instanceof Error ? error.message : String(error));
  }
  return { addresses, options, format, help };
}

export async function runOrderHistoryCli(argv: readonly string[]): Promise<void> {
  const parsed = parseOrderHistoryArgs(argv);
  if (parsed.help) {
    console.log(orderHistoryHelp);
    return;
  }
  const reports = await fetchWalletOrderHistory(parsed.addresses, parsed.options);
  console.log(formatWalletOrderHistory(reports, parsed.format));
  if (parsed.format !== 'table') {
    for (const report of reports) for (const warning of report.warnings) {
      console.error('Warning (' + report.address + '): ' + warning);
    }
  }
}
