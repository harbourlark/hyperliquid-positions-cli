import {
  RestClient,
  type AllMidsResponse,
  type OpenOrder,
  type PerpAccountSummaryResponse,
  type PerpPosition,
  type SpotBalance,
  type UserFill,
  type UserVaultDeposit,
} from '@siebly/hyperliquid-api';

export interface WalletSnapshotOptions {
  testnet?: boolean;
  includeOrders?: boolean;
  includeSpot?: boolean;
  includeVaults?: boolean;
  fillsLimit?: number;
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

export function isValidEvmAddress(address: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(address.trim());
}

export async function fetchWalletSnapshot(
  address: string,
  options: WalletSnapshotOptions = {},
): Promise<WalletSnapshot> {
  const user = address.trim();
  if (!isValidEvmAddress(user)) {
    throw new Error(`Invalid Hyperliquid wallet address: ${address}`);
  }

  const testnet = Boolean(options.testnet);
  const client = new RestClient({ testnet });

  const [summary, mids, openOrders, spotRes, fillsRes, vaultDeposits] = await Promise.all([
    client.getPerpAccountSummary({ user }),
    client.getAllMids(),
    options.includeOrders ? client.getOpenOrders({ user }) : Promise.resolve(undefined),
    options.includeSpot ? client.getSpotBalances({ user }) : Promise.resolve(undefined),
    options.fillsLimit && options.fillsLimit > 0 ? client.getUserFills({ user }) : Promise.resolve(undefined),
    options.includeVaults ? client.getUserVaultDeposits({ user }) : Promise.resolve(undefined),
  ]);

  return buildSnapshot(user, testnet, summary, mids, {
    openOrders,
    spotBalances: spotRes?.balances.filter((b) => toNum(b.total) > 0),
    recentFills: fillsRes ? fillsRes.slice(0, options.fillsLimit) : undefined,
    vaultDeposits: vaultDeposits?.filter((v) => toNum(v.equity) > 0),
  });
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
