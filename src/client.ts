import type {
  AllMidsResponse,
  OpenOrder,
  PerpAccountSummaryResponse,
  PerpPosition,
  SpotBalance,
  UserFill,
  UserVaultDeposit,
} from '@siebly/hyperliquid-api';
import { getHyperliquidRestClient, getSpotPairNames } from './clients.js';
import {
  dedupeAddresses,
  isValidEvmAddress,
  normalizeAddress,
  validateFillsLimit,
  validateTimeoutMs,
  withTimeout,
} from './validation.js';

export { isValidEvmAddress };

export interface WalletSnapshotOptions {
  testnet?: boolean;
  includeOrders?: boolean;
  includeSpot?: boolean;
  includeVaults?: boolean;
  fillsLimit?: number;
  timeoutMs?: number;
  /** Include positions and open orders on builder-deployed HIP-3 perp DEXs (default: true). */
  includeHip3?: boolean;
}

/** Margin summary of one perp DEX account (the default DEX or a HIP-3 DEX). */
export interface DexAccountSummary {
  /** Empty string for the default perp DEX, otherwise the HIP-3 DEX name (for example `xyz`). */
  dex: string;
  accountValue: number;
  totalNotional: number;
  totalMarginUsed: number;
  withdrawable: number;
}

export interface NormalizedPosition {
  coin: string;
  side: 'LONG' | 'SHORT';
  size: number;
  entryPx: number | null;
  markPx: number | null;
  positionValue: number;
  unrealizedPnl: number;
  returnOnEquityPct: number;
  leverage: string;
  marginUsed: number;
  liquidationPx: number | null;
}

export interface WalletSnapshot {
  address: string;
  fetchedAt: string;
  network: 'mainnet' | 'testnet';
  accountValue: number;
  totalNotional: number;
  totalMarginUsed: number;
  withdrawable: number;
  positions: NormalizedPosition[];
  /** Present when HIP-3 DEXs were queried: one entry per DEX with equity or positions. */
  dexAccounts?: DexAccountSummary[];
  openOrders?: OpenOrder[];
  spotBalances?: SpotBalance[];
  recentFills?: UserFill[];
  vaultDeposits?: UserVaultDeposit[];
  /**
   * Spot pair index (`@156`) to pair name (`USOL/USDC`), for spot coins that appear
   * in openOrders or recentFills. Present only when orders or fills were requested.
   */
  spotPairNames?: Record<string, string>;
}

/** Shared market data for a batch: HIP-3 DEX names and mid prices keyed by coin. */
export interface MarketContext {
  dexes: string[];
  mids: AllMidsResponse;
}

const HIP3_CONCURRENCY = 10;

function toNum(value: string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toNullableNum(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizePosition(pos: PerpPosition, mids: AllMidsResponse): NormalizedPosition {
  const szi = toNum(pos.szi);
  const midRaw = mids[pos.coin];
  return {
    coin: pos.coin,
    side: szi >= 0 ? 'LONG' : 'SHORT',
    size: Math.abs(szi),
    entryPx: toNullableNum(pos.entryPx),
    markPx: toNullableNum(midRaw),
    positionValue: toNum(pos.positionValue),
    unrealizedPnl: toNum(pos.unrealizedPnl),
    returnOnEquityPct: toNum(pos.returnOnEquity) * 100,
    leverage: `${pos.leverage.value}x ${pos.leverage.type}`,
    marginUsed: toNum(pos.marginUsed),
    liquidationPx: toNullableNum(pos.liquidationPx),
  };
}

/** Run tasks with limited concurrency, preserving input order. */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Load HIP-3 DEX names (when requested) and mid prices for the default DEX and
 * every HIP-3 DEX. HIP-3 mids are only returned when the DEX name is passed.
 */
export async function fetchMarketContext(
  testnet: boolean,
  includeHip3: boolean,
  timeoutMs: number,
): Promise<MarketContext> {
  const client = getHyperliquidRestClient(testnet);
  const dexes = includeHip3
    ? (await withTimeout(client.getPerpDexs(), timeoutMs, 'getPerpDexs'))
        .map((d) => d?.name ?? '')
        .filter((name) => name !== '')
    : [];

  const [defaultMids, ...hip3Mids] = await Promise.all([
    withTimeout(client.getAllMids(), timeoutMs, 'getAllMids'),
    ...dexes.map((dex) =>
      // A missing HIP-3 mid only leaves Mark empty, so do not fail the snapshot.
      withTimeout(client.getAllMids({ dex }), timeoutMs, `getAllMids(${dex})`).catch(
        (): AllMidsResponse => ({}),
      ),
    ),
  ]);

  const mids: AllMidsResponse = Object.assign({}, defaultMids, ...hip3Mids);
  return { dexes, mids };
}

interface FetchFlags {
  includeOrders: boolean;
  includeSpot: boolean;
  includeVaults: boolean;
  fillsLimit: number | undefined;
  timeoutMs: number;
}

async function fetchSingleWalletWithMids(
  user: string,
  testnet: boolean,
  market: MarketContext,
  options: FetchFlags,
): Promise<WalletSnapshot> {
  const client = getHyperliquidRestClient(testnet);
  const { timeoutMs } = options;

  const [summary, hip3Summaries, openOrders, hip3Orders, spotRes, fillsRes, vaultDeposits] =
    await Promise.all([
      withTimeout(client.getPerpAccountSummary({ user }), timeoutMs, 'getPerpAccountSummary'),
      mapLimit(market.dexes, HIP3_CONCURRENCY, (dex) =>
        withTimeout(
          client.getPerpAccountSummary({ user, dex }),
          timeoutMs,
          `getPerpAccountSummary(${dex})`,
        ),
      ),
      options.includeOrders
        ? withTimeout(client.getOpenOrders({ user }), timeoutMs, 'getOpenOrders')
        : Promise.resolve(undefined),
      options.includeOrders
        ? mapLimit(market.dexes, HIP3_CONCURRENCY, (dex) =>
            withTimeout(client.getOpenOrders({ user, dex }), timeoutMs, `getOpenOrders(${dex})`),
          )
        : Promise.resolve([]),
      options.includeSpot
        ? withTimeout(client.getSpotBalances({ user }), timeoutMs, 'getSpotBalances')
        : Promise.resolve(undefined),
      options.fillsLimit
        ? withTimeout(client.getUserFills({ user }), timeoutMs, 'getUserFills')
        : Promise.resolve(undefined),
      options.includeVaults
        ? withTimeout(client.getUserVaultDeposits({ user }), timeoutMs, 'getUserVaultDeposits')
        : Promise.resolve(undefined),
    ]);

  const orders = openOrders
    ? [...openOrders, ...hip3Orders.flat()].sort((a, b) => b.timestamp - a.timestamp)
    : undefined;
  const recentFills = fillsRes ? fillsRes.slice(0, options.fillsLimit) : undefined;

  let spotPairNames: Record<string, string> | undefined;
  if (orders || recentFills) {
    const spotCoins = [...(orders ?? []), ...(recentFills ?? [])]
      .map((row) => row.coin)
      .filter((coin) => coin.startsWith('@'));
    if (spotCoins.length > 0) {
      const names = await getSpotPairNames(testnet).catch(() => undefined);
      if (names) {
        spotPairNames = {};
        for (const coin of spotCoins) {
          const name = names.get(coin);
          if (name) spotPairNames[coin] = name;
        }
      }
    }
  }

  return buildSnapshot(user, testnet, summary, market, hip3Summaries, {
    openOrders: orders,
    // Keep negative totals, which can occur under portfolio margin.
    spotBalances: spotRes?.balances.filter((b) => toNum(b.total) !== 0),
    recentFills,
    vaultDeposits: vaultDeposits?.filter((v) => toNum(v.equity) > 0),
    spotPairNames,
  });
}

function resolveFlags(options: WalletSnapshotOptions): FetchFlags & { testnet: boolean; includeHip3: boolean } {
  return {
    testnet: Boolean(options.testnet),
    includeHip3: options.includeHip3 ?? true,
    includeOrders: Boolean(options.includeOrders),
    includeSpot: Boolean(options.includeSpot),
    includeVaults: Boolean(options.includeVaults),
    fillsLimit: validateFillsLimit(options.fillsLimit),
    timeoutMs: validateTimeoutMs(options.timeoutMs),
  };
}

export async function fetchWalletSnapshot(
  address: string,
  options: WalletSnapshotOptions = {},
): Promise<WalletSnapshot> {
  const user = normalizeAddress(address);
  const flags = resolveFlags(options);
  const market = await fetchMarketContext(flags.testnet, flags.includeHip3, flags.timeoutMs);
  return fetchSingleWalletWithMids(user, flags.testnet, market, flags);
}

export async function fetchWalletSnapshots(
  addresses: readonly string[],
  options: WalletSnapshotOptions = {},
): Promise<WalletSnapshot[]> {
  const uniqueAddresses = dedupeAddresses(addresses);
  if (uniqueAddresses.length === 0) {
    throw new Error('At least one Hyperliquid wallet address is required');
  }

  const flags = resolveFlags(options);
  // Share market metadata and mid prices across all wallets in the batch
  const market = await fetchMarketContext(flags.testnet, flags.includeHip3, flags.timeoutMs);

  return Promise.all(
    uniqueAddresses.map((user) => fetchSingleWalletWithMids(user, flags.testnet, market, flags)),
  );
}

function summariseDex(dex: string, summary: PerpAccountSummaryResponse): DexAccountSummary {
  return {
    dex,
    accountValue: toNum(summary.marginSummary.accountValue),
    totalNotional: toNum(summary.marginSummary.totalNtlPos),
    totalMarginUsed: toNum(summary.marginSummary.totalMarginUsed),
    withdrawable: toNum(summary.withdrawable),
  };
}

function buildSnapshot(
  address: string,
  testnet: boolean,
  summary: PerpAccountSummaryResponse,
  market: MarketContext,
  hip3Summaries: PerpAccountSummaryResponse[],
  extras: {
    openOrders?: OpenOrder[];
    spotBalances?: SpotBalance[];
    recentFills?: UserFill[];
    vaultDeposits?: UserVaultDeposit[];
    spotPairNames?: Record<string, string>;
  },
): WalletSnapshot {
  const positions = [summary, ...hip3Summaries]
    .flatMap((s) => s.assetPositions)
    .map((ap) => normalizePosition(ap.position, market.mids))
    .filter((p) => p.size > 0)
    .sort((a, b) => b.positionValue - a.positionValue);

  const dexAccounts = [
    summariseDex('', summary),
    ...hip3Summaries.map((s, i) => summariseDex(market.dexes[i] ?? '', s)),
  ];
  const usedDexAccounts = dexAccounts.filter(
    (d, i) => i === 0 || d.accountValue !== 0 || positions.some((p) => p.coin.startsWith(`${d.dex}:`)),
  );

  // Account totals cover the default perp DEX plus every HIP-3 DEX.
  const sum = (pick: (d: DexAccountSummary) => number): number =>
    dexAccounts.reduce((acc, d) => acc + pick(d), 0);

  return {
    address,
    fetchedAt: new Date().toISOString(),
    network: testnet ? 'testnet' : 'mainnet',
    accountValue: sum((d) => d.accountValue),
    totalNotional: sum((d) => d.totalNotional),
    totalMarginUsed: sum((d) => d.totalMarginUsed),
    withdrawable: sum((d) => d.withdrawable),
    positions,
    ...(market.dexes.length > 0 ? { dexAccounts: usedDexAccounts } : {}),
    ...(extras.openOrders ? { openOrders: extras.openOrders } : {}),
    ...(extras.spotBalances ? { spotBalances: extras.spotBalances } : {}),
    ...(extras.recentFills ? { recentFills: extras.recentFills } : {}),
    ...(extras.vaultDeposits ? { vaultDeposits: extras.vaultDeposits } : {}),
    ...(extras.spotPairNames ? { spotPairNames: extras.spotPairNames } : {}),
  };
}
