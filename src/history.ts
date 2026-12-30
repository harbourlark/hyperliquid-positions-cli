import type {
  GetUserFillsByTimeRequest,
  GetUserFundingHistoryRequest,
  RestClient,
  UserFill,
  UserFunding,
  UserFundingDelta,
} from '@siebly/hyperliquid-api';
import { getHyperliquidRestClient, getSpotPairNames } from './clients.js';
import { normalizeAddress, validateTimeoutMs, withTimeout } from './validation.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const MAX_DATE_MS = 8_640_000_000_000_000;
export const DEFAULT_HISTORY_MAX_PAGES = 10;

export type AccountHistoryClient = Pick<
  RestClient,
  'getUserFillsByTime' | 'getUserFundingHistory' | 'getSpotMetadata'
>;

export interface AccountHistoryOptions {
  testnet?: boolean;
  /** Inclusive Unix time in milliseconds. Defaults to seven days before endTime. */
  startTime?: number;
  /** Inclusive Unix time in milliseconds. Defaults to now. */
  endTime?: number;
  /** Exact coin names or spot pair names, such as BTC, xyz:GOLD, @156 or USOL/USDC. */
  coins?: readonly string[];
  /** Include builder-deployed HIP-3 markets (default: true). */
  includeHip3?: boolean;
  /** Maximum requests for each of fills and funding, from 1 to 100 (default: 10). */
  maxPages?: number;
  timeoutMs?: number;
  client?: AccountHistoryClient;
}

export interface HistoryPagination {
  pages: number;
  /** Whether pagination reached the end of the data the exchange made available. */
  complete: boolean;
  lastRetrievedTime: number | null;
  stopReason: 'end' | 'max-pages' | 'timestamp-limit';
}

interface HistoryEventBase {
  time: number;
  coin: string;
  hash: string;
}

export interface HistoryFill extends HistoryEventBase {
  type: 'fill';
  side: UserFill['side'];
  direction: UserFill['dir'];
  price: number;
  size: number;
  notional: number;
  closedPnl: number;
  liquidity: 'maker' | 'taker';
  orderId: UserFill['oid'];
  tradeId: UserFill['tid'];
}

export interface HistoryFunding extends HistoryEventBase {
  type: 'funding';
  amount: number;
  positionSize: number;
  fundingRate: number;
  samples: UserFundingDelta['nSamples'];
}

export type HistoryEvent = HistoryFill | HistoryFunding;

export interface HistoryTotals {
  fillCount: number;
  fundingCount: number;
  volume: number;
  closedPnl: number;
  fundingReceived: number;
  /** Funding paid, recorded as a positive number. */
  fundingPaid: number;
  /** Positive when funding received exceeds funding paid. */
  netFunding: number;
  /** Closed PnL plus net funding. */
  combinedPnl: number;
}

export interface HistoryMarket extends HistoryTotals {
  coin: string;
  name: string;
  market: 'perp' | 'hip3' | 'spot' | 'outcome';
  buySize: number;
  sellSize: number;
  averageBuyPx: number | null;
  averageSellPx: number | null;
  makerFills: number;
  takerFills: number;
}

export interface HistoryDay extends HistoryTotals {
  /** UTC calendar day, YYYY-MM-DD. */
  date: string;
}

export interface AccountHistory {
  address: string;
  network: 'mainnet' | 'testnet';
  startTime: number;
  endTime: number;
  complete: boolean;
  pagination: {
    fills: HistoryPagination;
    funding: HistoryPagination;
  };
  warnings: string[];
  markets: HistoryMarket[];
  /** Default perp DEX only, so totals use the same collateral currency. */
  defaultPerpTotals: HistoryTotals;
  /** Daily summaries for the default perp DEX. */
  defaultPerpDaily: HistoryDay[];
  /** Individual fills and funding payments, oldest first. */
  events: HistoryEvent[];
}

export function parseHistoryDuration(value: string): number {
  const match = /^(\d+(?:\.\d+)?)([mhdw])$/.exec(value.trim());
  if (!match) {
    throw new Error('History period must be a positive duration such as 30m, 12h, 7d or 2w.');
  }
  const units: Record<string, number> = {
    m: 60_000,
    h: HOUR_MS,
    d: DAY_MS,
    w: 7 * DAY_MS,
  };
  const ms = Math.round(Number(match[1]) * units[match[2]!]!);
  if (!Number.isSafeInteger(ms) || ms <= 0) {
    throw new Error('History period must be a positive duration such as 30m, 12h, 7d or 2w.');
  }
  return ms;
}

/** Parse a UTC date, an ISO 8601 timestamp with a time zone, or Unix milliseconds. */
export function parseHistoryTime(value: string): number {
  const input = value.trim();
  if (/^\d{10,16}$/.test(input)) {
    const ms = Number(input);
    if (Number.isSafeInteger(ms) && ms <= MAX_DATE_MS) return ms;
  } else {
    const match =
      /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/.exec(
        input,
      );
    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
      const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
      const hour = Number(match[4] ?? 0);
      const minute = Number(match[5] ?? 0);
      const second = Number(match[6] ?? 0);
      const parsed = Date.parse(input);
      if (
        days !== undefined &&
        day >= 1 &&
        day <= days &&
        hour < 24 &&
        minute < 60 &&
        second < 60 &&
        Number.isFinite(parsed)
      ) {
        return parsed;
      }
    }
  }
  throw new Error(
    `Invalid history time: ${JSON.stringify(value)}. Use YYYY-MM-DD (UTC midnight), an ISO 8601 timestamp with Z or a time zone offset, or Unix milliseconds.`,
  );
}

export function validateHistoryOptions(options: AccountHistoryOptions): {
  startTime: number;
  endTime: number;
  maxPages: number;
  timeoutMs: number;
} {
  const endTime = options.endTime ?? Date.now();
  const startTime = options.startTime ?? Math.max(0, endTime - 7 * DAY_MS);
  for (const [name, value] of [
    ['startTime', startTime],
    ['endTime', endTime],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 0 || value > MAX_DATE_MS) {
      throw new Error(`${name} must be a non-negative Unix timestamp in milliseconds.`);
    }
  }
  if (startTime > endTime) {
    throw new Error('History start time must not be after the end time.');
  }
  const maxPages = options.maxPages ?? DEFAULT_HISTORY_MAX_PAGES;
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 100) {
    throw new Error('maxPages must be an integer between 1 and 100.');
  }
  if (options.coins?.some((coin) => coin.trim() === '')) {
    throw new Error('History coin filters must not contain empty names.');
  }
  return { startTime, endTime, maxPages, timeoutMs: validateTimeoutMs(options.timeoutMs) };
}

function numeric(value: string, field: string): number {
  const parsed = Number(value);
  if (typeof value !== 'string' || value.trim() === '' || !Number.isFinite(parsed)) {
    throw new Error(`Hyperliquid returned an invalid ${field} value in account history.`);
  }
  return parsed;
}

function fillKey(fill: UserFill): string {
  return JSON.stringify([
    fill.time,
    fill.coin,
    fill.tid,
    fill.oid,
    fill.side,
    fill.hash,
    fill.px,
    fill.sz,
    fill.startPosition,
  ]);
}

function fundingKey(entry: UserFunding): string {
  const { coin, usdc, szi, fundingRate, nSamples } = entry.delta;
  return JSON.stringify([entry.time, entry.hash, coin, usdc, szi, fundingRate, nSamples]);
}

export async function paginate<T extends { time: number }>(
  load: (startTime: number) => Promise<T[]>,
  keyOf: (row: T) => string,
  startTime: number,
  endTime: number,
  maxPages: number,
  pageLimit: number,
): Promise<{ rows: T[]; pagination: HistoryPagination }> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let cursor = startTime;
  let lastRetrievedTime: number | null = null;
  const pagination: HistoryPagination = {
    pages: 0,
    complete: false,
    lastRetrievedTime: null,
    stopReason: 'max-pages',
  };
  const finish = (stopReason: HistoryPagination['stopReason']) => {
    pagination.stopReason = stopReason;
    pagination.complete = stopReason === 'end';
    pagination.lastRetrievedTime = lastRetrievedTime;
    rows.sort((a, b) => a.time - b.time);
    return { rows, pagination };
  };

  for (let pageNumber = 0; pageNumber < maxPages; pageNumber++) {
    const page = await load(cursor);
    pagination.pages++;
    if (!Array.isArray(page)) {
      throw new Error('Hyperliquid returned an invalid account history response.');
    }
    if (page.length === 0) return finish('end');

    let added = 0;
    let last = cursor;
    let onlyBoundary = true;
    for (const row of page) {
      if (!Number.isSafeInteger(row.time) || row.time < cursor || row.time > endTime) {
        throw new Error('Hyperliquid returned account history outside the requested time range.');
      }
      last = Math.max(last, row.time);
      if (row.time !== cursor) onlyBoundary = false;
      const key = keyOf(row);
      if (!seen.has(key)) {
        seen.add(key);
        rows.push(row);
        added++;
      }
    }
    lastRetrievedTime = Math.max(lastRetrievedTime ?? last, last);

    // The inclusive cursor repeats the final timestamp of the previous page.
    if (added === 0) {
      return finish(onlyBoundary && page.length < pageLimit ? 'end' : 'timestamp-limit');
    }

    // Responses can also be limited by the number of distinct blocks, so even a
    // short page needs a further request before the range is considered complete.
    cursor = last;
  }
  return finish('max-pages');
}

function marketType(coin: string): HistoryMarket['market'] {
  if (coin.includes(':')) return 'hip3';
  if (coin.startsWith('@') || coin.includes('/')) return 'spot';
  if (coin.startsWith('#')) return 'outcome';
  return 'perp';
}

function emptyTotals(): HistoryTotals {
  return {
    fillCount: 0,
    fundingCount: 0,
    volume: 0,
    closedPnl: 0,
    fundingReceived: 0,
    fundingPaid: 0,
    netFunding: 0,
    combinedPnl: 0,
  };
}

function addTotals(total: HistoryTotals, event: HistoryEvent): void {
  if (event.type === 'fill') {
    total.fillCount++;
    total.volume += event.notional;
    total.closedPnl += event.closedPnl;
  } else {
    total.fundingCount++;
    if (event.amount >= 0) total.fundingReceived += event.amount;
    else total.fundingPaid -= event.amount;
    total.netFunding += event.amount;
  }
  total.combinedPnl = total.closedPnl + total.netFunding;
}

/**
 * Read and summarise a wallet's fills and funding payments over a time range.
 * Public account data only; no API key or private key is required.
 */
export async function fetchAccountHistory(
  address: string,
  options: AccountHistoryOptions = {},
): Promise<AccountHistory> {
  const user = normalizeAddress(address);
  const { startTime, endTime, maxPages, timeoutMs } = validateHistoryOptions(options);
  const testnet = Boolean(options.testnet);
  const client = options.client ?? getHyperliquidRestClient(testnet);

  const fills = await paginate(
    (cursor) => {
      const request: GetUserFillsByTimeRequest & { user: string } = {
        user,
        startTime: cursor,
        endTime,
        aggregateByTime: false,
      };
      return withTimeout(client.getUserFillsByTime(request), timeoutMs, 'getUserFillsByTime');
    },
    fillKey,
    startTime,
    endTime,
    maxPages,
    2000,
  );
  const funding = await paginate(
    (cursor) => {
      const request: GetUserFundingHistoryRequest = { user, startTime: cursor, endTime };
      return withTimeout(
        client.getUserFundingHistory(request),
        timeoutMs,
        'getUserFundingHistory',
      );
    },
    fundingKey,
    startTime,
    endTime,
    maxPages,
    500,
  );

  const warnings: string[] = [];
  for (const [label, result] of [
    ['Fills', fills],
    ['Funding', funding],
  ] as const) {
    if (!result.pagination.complete) {
      const last = result.pagination.lastRetrievedTime;
      const until = last === null ? '' : ` (last retrieved: ${new Date(last).toISOString()})`;
      warnings.push(
        result.pagination.stopReason === 'max-pages'
          ? `${label} history is incomplete because the page limit was reached${until}. Increase maxPages or request a shorter time range.`
          : `${label} history may be incomplete because pagination could not advance${until}. Request a shorter time range.`,
      );
    }
  }
  if (fills.rows.length >= 10_000) {
    warnings.push('Hyperliquid only makes the 10,000 most recent fills available; older fills may be missing.');
  }

  const filters = (options.coins ?? []).map((coin) => coin.trim());
  const needsNames =
    fills.rows.some((fill) => fill.coin.startsWith('@')) ||
    filters.some((coin) => coin.includes('/'));
  let names = new Map<string, string>();
  if (needsNames) {
    try {
      if (options.client) {
        const meta = await withTimeout(options.client.getSpotMetadata(), timeoutMs, 'getSpotMetadata');
        const tokens = new Map(meta.tokens.map((token) => [token.index, token.name]));
        for (const pair of meta.universe) {
          const base = tokens.get(pair.tokens[0]);
          const quote = tokens.get(pair.tokens[1]);
          if (pair.name.startsWith('@') && base && quote) {
            names.set(pair.name, `${base}/${quote}`);
          }
        }
      } else {
        names = await withTimeout(getSpotPairNames(testnet), timeoutMs, 'getSpotMetadata');
      }
    } catch (error) {
      if (filters.some((coin) => coin.includes('/') && coin !== 'PURR/USDC')) throw error;
      warnings.push('Spot pair names could not be loaded; spot markets are shown by their index.');
    }
  }

  const includeHip3 = options.includeHip3 ?? true;
  const matches = (coin: string): boolean => {
    if (!includeHip3 && coin.includes(':')) return false;
    if (filters.length === 0) return true;
    const name = names.get(coin) ?? coin;
    return filters.some(
      (filter) =>
        filter.toLowerCase() === coin.toLowerCase() || filter.toLowerCase() === name.toLowerCase(),
    );
  };

  const events: HistoryEvent[] = [];
  for (const fill of fills.rows) {
    if (!matches(fill.coin)) continue;
    const price = numeric(fill.px, 'price');
    const size = numeric(fill.sz, 'size');
    events.push({
      type: 'fill',
      time: fill.time,
      coin: fill.coin,
      hash: fill.hash,
      side: fill.side,
      direction: fill.dir,
      price,
      size,
      notional: price * size,
      closedPnl: numeric(fill.closedPnl, 'closed PnL'),
      liquidity: fill.crossed ? 'taker' : 'maker',
      orderId: fill.oid,
      tradeId: fill.tid,
    });
  }
  for (const entry of funding.rows) {
    if (!matches(entry.delta.coin)) continue;
    events.push({
      type: 'funding',
      time: entry.time,
      coin: entry.delta.coin,
      hash: entry.hash,
      amount: numeric(entry.delta.usdc, 'funding'),
      positionSize: numeric(entry.delta.szi, 'funding position'),
      fundingRate: numeric(entry.delta.fundingRate, 'funding rate'),
      samples: entry.delta.nSamples,
    });
  }
  events.sort((a, b) => a.time - b.time);

  const markets = new Map<string, HistoryMarket>();
  const buyNotionals = new Map<string, number>();
  const sellNotionals = new Map<string, number>();
  const days = new Map<string, HistoryDay>();
  const defaultPerpTotals = emptyTotals();

  for (const event of events) {
    let market = markets.get(event.coin);
    if (!market) {
      market = {
        ...emptyTotals(),
        coin: event.coin,
        name: names.get(event.coin) ?? event.coin,
        market: marketType(event.coin),
        buySize: 0,
        sellSize: 0,
        averageBuyPx: null,
        averageSellPx: null,
        makerFills: 0,
        takerFills: 0,
      };
      markets.set(event.coin, market);
    }
    addTotals(market, event);
    if (event.type === 'fill') {
      if (event.side === 'B') {
        market.buySize += event.size;
        const total = (buyNotionals.get(event.coin) ?? 0) + event.notional;
        buyNotionals.set(event.coin, total);
        market.averageBuyPx = market.buySize > 0 ? total / market.buySize : null;
      } else {
        market.sellSize += event.size;
        const total = (sellNotionals.get(event.coin) ?? 0) + event.notional;
        sellNotionals.set(event.coin, total);
        market.averageSellPx = market.sellSize > 0 ? total / market.sellSize : null;
      }
      if (event.liquidity === 'maker') market.makerFills++;
      else market.takerFills++;
    }
    if (market.market === 'perp') {
      addTotals(defaultPerpTotals, event);
      const date = new Date(event.time).toISOString().slice(0, 10);
      let day = days.get(date);
      if (!day) {
        day = { date, ...emptyTotals() };
        days.set(date, day);
      }
      addTotals(day, event);
    }
  }

  return {
    address: user,
    network: testnet ? 'testnet' : 'mainnet',
    startTime,
    endTime,
    complete: fills.pagination.complete && funding.pagination.complete,
    pagination: { fills: fills.pagination, funding: funding.pagination },
    warnings,
    markets: [...markets.values()].sort(
      (a, b) => b.volume - a.volume || a.coin.localeCompare(b.coin),
    ),
    defaultPerpTotals,
    defaultPerpDaily: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    events,
  };
}
