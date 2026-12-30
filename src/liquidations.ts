import type { RestClient } from '@siebly/hyperliquid-api';
import { getHyperliquidRestClient } from './clients.js';
import { paginate, validateHistoryOptions, type AccountHistoryOptions, type HistoryPagination } from './history.js';
import { normalizeAddress, withTimeout } from './validation.js';

export type LiquidationHistoryClient = Pick<
  RestClient,
  'getUserFillsByTime' | 'getUserNonFundingLedgerUpdates'
>;

export interface LiquidationHistoryOptions
  extends Omit<AccountHistoryOptions, 'client'> {
  client?: LiquidationHistoryClient;
  /** Include fills where this wallet was the counterparty to another user's liquidation. */
  includeCounterparty?: boolean;
}

export interface LedgerLiquidation {
  time: number;
  hash: string;
  leverageType: 'Cross' | 'Isolated';
  accountValue: number;
  /** Combined notional value reported for the whole ledger entry. */
  liquidatedNotional: number | null;
  positions: Array<{
    coin: string;
    side: 'long' | 'short' | 'unknown';
    size: number;
  }>;
}

export interface LiquidationFill {
  time: number;
  hash: string;
  coin: string;
  role: 'liquidated' | 'counterparty' | 'unknown';
  liquidatedUser: string | null;
  method: string;
  side: 'buy' | 'sell';
  positionSide: 'long' | 'short' | 'unknown';
  price: number;
  markPrice: number;
  size: number;
  notional: number;
  closedPnl: number;
  orderId: number;
  tradeId: number;
}

export interface LiquidationMarket {
  coin: string;
  /** Number of fills in which this wallet was liquidated. */
  fills: number;
  size: number;
  notional: number;
  averagePrice: number;
  closedPnl: number;
}

export interface LiquidationHistory {
  address: string;
  network: 'mainnet' | 'testnet';
  startTime: number;
  endTime: number;
  complete: boolean;
  pagination: {
    ledger: HistoryPagination;
    fills: HistoryPagination;
  };
  warnings: string[];
  ledger: LedgerLiquidation[];
  fills: LiquidationFill[];
  /** Summaries of this wallet's own liquidated fills only. */
  markets: LiquidationMarket[];
}

function numeric(value: unknown, field: string): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n)) {
    throw new Error(`Hyperliquid returned an invalid ${field} value in liquidation history.`);
  }
  return n;
}

/** Read ledger liquidations and liquidation fills for a public wallet address. */
export async function fetchLiquidationHistory(
  address: string,
  options: LiquidationHistoryOptions = {},
): Promise<LiquidationHistory> {
  const user = normalizeAddress(address);
  const { startTime, endTime, maxPages, timeoutMs } = validateHistoryOptions({
    ...(options.startTime !== undefined ? { startTime: options.startTime } : {}),
    ...(options.endTime !== undefined ? { endTime: options.endTime } : {}),
    ...(options.maxPages !== undefined ? { maxPages: options.maxPages } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.coins !== undefined ? { coins: options.coins } : {}),
  });
  const client = options.client ?? getHyperliquidRestClient(Boolean(options.testnet));

  const ledger = await paginate(
    (cursor) =>
      withTimeout(
        client.getUserNonFundingLedgerUpdates({ user, startTime: cursor, endTime }),
        timeoutMs,
        'getUserNonFundingLedgerUpdates',
      ),
    (entry) => JSON.stringify(entry),
    startTime,
    endTime,
    maxPages,
    500,
  );
  const fills = await paginate(
    (cursor) =>
      withTimeout(
        client.getUserFillsByTime({
          user,
          startTime: cursor,
          endTime,
          aggregateByTime: false,
        }),
        timeoutMs,
        'getUserFillsByTime',
      ),
    (fill) =>
      JSON.stringify([
        fill.time, fill.coin, fill.tid, fill.oid, fill.side,
        fill.hash, fill.px, fill.sz, fill.startPosition,
      ]),
    startTime,
    endTime,
    maxPages,
    2000,
  );

  const filters = new Set((options.coins ?? []).map((coin) => coin.trim()));
  const matches = (coin: string): boolean =>
    (filters.size === 0 || filters.has(coin)) &&
    (options.includeHip3 !== false || !coin.includes(':'));

  const ledgerEvents: LedgerLiquidation[] = [];
  for (const entry of ledger.rows) {
    const delta = entry.delta;
    if (delta.type !== 'liquidation') continue;
    const positions: LedgerLiquidation['positions'] = [];
    for (const p of delta.liquidatedPositions) {
      if (!matches(p.coin)) continue;
      const size = numeric(p.szi, 'position size');
      positions.push({
        coin: p.coin,
        side: size > 0 ? 'long' : size < 0 ? 'short' : 'unknown',
        size: Math.abs(size),
      });
    }
    if (positions.length === 0) {
      const unfiltered = filters.size === 0 && options.includeHip3 !== false;
      if (!unfiltered || delta.liquidatedPositions.length > 0) continue;
    }
    ledgerEvents.push({
      time: entry.time,
      hash: entry.hash,
      leverageType: delta.leverageType,
      accountValue: numeric(delta.accountValue, 'account value'),
      liquidatedNotional:
        delta.liquidatedNtlPos === undefined
          ? null
          : numeric(delta.liquidatedNtlPos, 'liquidated notional'),
      positions,
    });
  }

  const liquidationFills: LiquidationFill[] = [];
  for (const fill of fills.rows) {
    const details = fill.liquidation;
    if (details === undefined || details === null || !matches(fill.coin)) continue;
    if (typeof details !== 'object') {
      throw new Error('Hyperliquid returned invalid liquidation details in a fill.');
    }
    const d = details as Record<string, unknown>;
    const liquidatedUser = typeof d.liquidatedUser === 'string' ? d.liquidatedUser : null;
    const role: LiquidationFill['role'] =
      liquidatedUser === null
        ? 'unknown'
        : liquidatedUser.toLowerCase() === user.toLowerCase()
          ? 'liquidated'
          : 'counterparty';
    if (role === 'counterparty' && !options.includeCounterparty) continue;
    if (typeof d.method !== 'string') {
      throw new Error('Hyperliquid returned an invalid liquidation method in a fill.');
    }
    const price = numeric(fill.px, 'price');
    const size = numeric(fill.sz, 'size');
    liquidationFills.push({
      time: fill.time,
      hash: fill.hash,
      coin: fill.coin,
      role,
      liquidatedUser,
      method: d.method,
      side: fill.side === 'A' ? 'sell' : 'buy',
      positionSide:
        role !== 'liquidated' ? 'unknown' : fill.side === 'A' ? 'long' : 'short',
      price,
      markPrice: numeric(d.markPx, 'mark price'),
      size,
      notional: price * size,
      closedPnl: numeric(fill.closedPnl, 'closed PnL'),
      orderId: fill.oid,
      tradeId: fill.tid,
    });
  }

  const markets = new Map<string, LiquidationMarket>();
  for (const fill of liquidationFills) {
    if (fill.role !== 'liquidated') continue;
    const m = markets.get(fill.coin) ?? {
      coin: fill.coin,
      fills: 0,
      size: 0,
      notional: 0,
      averagePrice: 0,
      closedPnl: 0,
    };
    m.fills++;
    m.size += fill.size;
    m.notional += fill.notional;
    m.closedPnl += fill.closedPnl;
    m.averagePrice = m.size > 0 ? m.notional / m.size : 0;
    markets.set(fill.coin, m);
  }

  const warnings: string[] = [];
  for (const [label, result] of [
    ['Ledger', ledger],
    ['Fills', fills],
  ] as const) {
    if (!result.pagination.complete) {
      warnings.push(
        `${label} liquidation history may be incomplete because ${
          result.pagination.stopReason === 'max-pages'
            ? 'the page limit was reached. Increase maxPages or request a shorter time range.'
            : 'pagination could not advance. Request a shorter time range.'
        }`,
      );
    }
  }
  if (fills.rows.length >= 10_000) {
    warnings.push('Hyperliquid only makes the 10,000 most recent fills available; older fills may be missing.');
  }

  return {
    address: user,
    network: options.testnet ? 'testnet' : 'mainnet',
    startTime,
    endTime,
    complete: ledger.pagination.complete && fills.pagination.complete,
    pagination: { ledger: ledger.pagination, fills: fills.pagination },
    warnings,
    ledger: ledgerEvents,
    fills: liquidationFills,
    markets: [...markets.values()].sort(
      (a, b) => b.notional - a.notional || a.coin.localeCompare(b.coin),
    ),
  };
}

function csvLine(values: Array<string | number | boolean | null>): string {
  return values
    .map((value) => {
      if (value === null) return '';
      let text = String(value);
      if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = "'" + text;
      return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
    })
    .join(',');
}

/** Export ledger entries and liquidation fills as separate CSV record types. */
export function formatLiquidationHistoryCsv(histories: readonly LiquidationHistory[]): string {
  const lines = [
    'address,network,time,record_type,coin,side,role,method,size,price,mark_price,notional,closed_pnl,account_value,hash,complete',
  ];
  for (const h of histories) {
    const initial = lines.length;
    for (const e of h.ledger) {
      const base = [h.address, h.network, new Date(e.time).toISOString()];
      // Emit one row per ledger entry so combined values are not counted more than once.
      lines.push(csvLine([
        ...base, 'ledger',
        e.positions.map((p) => p.coin).join(';'),
        e.positions.map((p) => p.side).join(';'),
        'liquidated', e.leverageType,
        e.positions.length === 1 ? e.positions[0]!.size : null,
        null, null, e.liquidatedNotional, null, e.accountValue, e.hash, h.complete,
      ]));
    }
    for (const f of h.fills) {
      lines.push(csvLine([
        h.address, h.network, new Date(f.time).toISOString(), 'fill', f.coin,
        f.positionSide, f.role, f.method, f.size, f.price, f.markPrice,
        f.notional, f.closedPnl, null, f.hash, h.complete,
      ]));
    }
    if (lines.length === initial && !h.complete) {
      lines.push(csvLine([
        h.address, h.network, null, 'incomplete',
        ...Array<null>(11).fill(null), false,
      ]));
    }
  }
  return lines.join('\n');
}

function table(headers: string[], rows: string[][]): string[] {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)),
  );
  const line = (row: string[]) =>
    row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join('  ').trimEnd();
  return [line(headers), widths.map((w) => '-'.repeat(w)).join('  '), ...rows.map(line)];
}

const show = (n: number): string => String(Number(n.toPrecision(8)));

export function formatLiquidationHistoryTable(h: LiquidationHistory): string {
  const lines = [
    `Wallet: ${h.address} (${h.network})`,
    `Liquidation history: ${new Date(h.startTime).toISOString()} to ${new Date(h.endTime).toISOString()} (inclusive)`,
    '',
  ];
  if (h.ledger.length === 0 && h.fills.length === 0) {
    lines.push('No liquidations found in the retrieved records.');
  }
  if (h.markets.length > 0) {
    lines.push(
      'Liquidated fills by market',
      ...table(
        ['Market', 'Fills', 'Size', 'Notional', 'Average price', 'Closed PnL'],
        h.markets.map((m) => [
          m.coin, String(m.fills), show(m.size), show(m.notional),
          show(m.averagePrice), show(m.closedPnl),
        ]),
      ),
      '',
    );
  }
  if (h.fills.length > 0) {
    lines.push(
      `Liquidation fills (${h.fills.length})`,
      ...table(
        ['Time (UTC)', 'Market', 'Role', 'Position', 'Method', 'Size', 'Price', 'Mark price', 'Closed PnL'],
        h.fills.slice(-50).map((f) => [
          new Date(f.time).toISOString(), f.coin, f.role, f.positionSide,
          f.method, show(f.size), show(f.price), show(f.markPrice), show(f.closedPnl),
        ]),
      ),
    );
    if (h.fills.length > 50) lines.push('Showing the latest 50 fills. Use JSON or CSV for all fills.');
    lines.push('');
  }
  if (h.ledger.length > 0) {
    lines.push(
      `Ledger liquidations (${h.ledger.length})`,
      ...table(
        ['Time (UTC)', 'Margin', 'Positions', 'Combined notional', 'Account value'],
        h.ledger.slice(-50).map((e) => [
          new Date(e.time).toISOString(), e.leverageType,
          e.positions.map((p) => `${p.coin} ${p.side} ${show(p.size)}`).join('; ') || '-',
          e.liquidatedNotional === null ? '-' : show(e.liquidatedNotional),
          show(e.accountValue),
        ]),
      ),
    );
    if (h.ledger.length > 50) lines.push('Showing the latest 50 ledger entries. Use JSON or CSV for all entries.');
  }
  for (const warning of h.warnings) lines.push(`Warning: ${warning}`);
  return lines.join('\n').trimEnd();
}
