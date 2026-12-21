import type {
  AllMidsResponse,
  OpenOrder,
  PerpAccountSummaryResponse,
  PerpPosition,
  SpotBalance,
  UserFill,
  UserVaultDeposit,
} from '@siebly/hyperliquid-api';
import { getHyperliquidRestClient } from './clients.js';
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
  openOrders?: OpenOrder[];
  spotBalances?: SpotBalance[];
  recentFills?: UserFill[];
  vaultDeposits?: UserVaultDeposit[];
}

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

async function fetchSingleWalletWithMids(
  user: string,
  testnet: boolean,
  mids: AllMidsResponse,
  options: {
    includeOrders: boolean;
    includeSpot: boolean;
    includeVaults: boolean;
    fillsLimit: number | undefined;
    timeoutMs: number;
  },
): Promise<WalletSnapshot> {
  const client = getHyperliquidRestClient(testnet);

  const [summary, openOrders, spotRes, fillsRes, vaultDeposits] = await Promise.all([
    withTimeout(client.getPerpAccountSummary({ user }), options.timeoutMs, 'getPerpAccountSummary'),
    options.includeOrders
      ? withTimeout(client.getOpenOrders({ user }), options.timeoutMs, 'getOpenOrders')
      : Promise.resolve(undefined),
    options.includeSpot
      ? withTimeout(client.getSpotBalances({ user }), options.timeoutMs, 'getSpotBalances')
      : Promise.resolve(undefined),
    options.fillsLimit
      ? withTimeout(client.getUserFills({ user }), options.timeoutMs, 'getUserFills')
      : Promise.resolve(undefined),
    options.includeVaults
      ? withTimeout(client.getUserVaultDeposits({ user }), options.timeoutMs, 'getUserVaultDeposits')
      : Promise.resolve(undefined),
  ]);

  return buildSnapshot(user, testnet, summary, mids, {
    openOrders,
    spotBalances: spotRes?.balances.filter((b) => toNum(b.total) > 0),
    recentFills: fillsRes ? fillsRes.slice(0, options.fillsLimit) : undefined,
    vaultDeposits: vaultDeposits?.filter((v) => toNum(v.equity) > 0),
  });
}

export async function fetchWalletSnapshot(
  address: string,
  options: WalletSnapshotOptions = {},
): Promise<WalletSnapshot> {
  const user = normalizeAddress(address);
  const testnet = Boolean(options.testnet);
  const fillsLimit = validateFillsLimit(options.fillsLimit);
  const timeoutMs = validateTimeoutMs(options.timeoutMs);
  const client = getHyperliquidRestClient(testnet);

  const mids = await withTimeout(client.getAllMids(), timeoutMs, 'getAllMids');
  return fetchSingleWalletWithMids(user, testnet, mids, {
    includeOrders: Boolean(options.includeOrders),
    includeSpot: Boolean(options.includeSpot),
    includeVaults: Boolean(options.includeVaults),
    fillsLimit,
    timeoutMs,
  });
}

export async function fetchWalletSnapshots(
  addresses: readonly string[],
  options: WalletSnapshotOptions = {},
): Promise<WalletSnapshot[]> {
  const uniqueAddresses = dedupeAddresses(addresses);
  if (uniqueAddresses.length === 0) {
    throw new Error('At least one Hyperliquid wallet address is required');
  }

  const testnet = Boolean(options.testnet);
  const fillsLimit = validateFillsLimit(options.fillsLimit);
  const timeoutMs = validateTimeoutMs(options.timeoutMs);
  const client = getHyperliquidRestClient(testnet);

  // Share a single allMids request across all wallets in the batch
  const mids = await withTimeout(client.getAllMids(), timeoutMs, 'getAllMids');

  return Promise.all(
    uniqueAddresses.map((user) =>
      fetchSingleWalletWithMids(user, testnet, mids, {
        includeOrders: Boolean(options.includeOrders),
        includeSpot: Boolean(options.includeSpot),
        includeVaults: Boolean(options.includeVaults),
        fillsLimit,
        timeoutMs,
      }),
    ),
  );
}

function buildSnapshot(
  address: string,
  testnet: boolean,
  summary: PerpAccountSummaryResponse,
  mids: AllMidsResponse,
  extras: {
    openOrders?: OpenOrder[];
    spotBalances?: SpotBalance[];
    recentFills?: UserFill[];
    vaultDeposits?: UserVaultDeposit[];
  },
): WalletSnapshot {
  const positions = summary.assetPositions
    .map((ap) => normalizePosition(ap.position, mids))
    .filter((p) => p.size > 0)
    .sort((a, b) => b.positionValue - a.positionValue);

  return {
    address,
    fetchedAt: new Date().toISOString(),
    network: testnet ? 'testnet' : 'mainnet',
    accountValue: toNum(summary.marginSummary.accountValue),
    totalNotional: toNum(summary.marginSummary.totalNtlPos),
    totalMarginUsed: toNum(summary.marginSummary.totalMarginUsed),
    withdrawable: toNum(summary.withdrawable),
    positions,
    ...(extras.openOrders ? { openOrders: extras.openOrders } : {}),
    ...(extras.spotBalances ? { spotBalances: extras.spotBalances } : {}),
    ...(extras.recentFills ? { recentFills: extras.recentFills } : {}),
    ...(extras.vaultDeposits ? { vaultDeposits: extras.vaultDeposits } : {}),
  };
}
