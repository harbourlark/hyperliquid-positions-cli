import type { NormalizedPosition, WalletSnapshot } from './client.js';

export type LiquidationRiskTier = 'critical' | 'warning' | 'moderate' | 'safe' | 'none';

export interface LiquidationBuffer {
  referencePx: number | null;
  liquidationPx: number | null;
  distanceUsd: number | null;
  distancePct: number | null;
  riskTier: LiquidationRiskTier;
}

export interface RankedPosition {
  rank: number;
  position: NormalizedPosition;
  notionalSharePct: number;
  liquidationBuffer: LiquidationBuffer;
}

export type PositionSortBy = 'notional' | 'pnl' | 'roe' | 'margin' | 'liquidation-distance';

export interface RankPositionsOptions {
  sortBy?: PositionSortBy;
  side?: 'LONG' | 'SHORT';
  minNotional?: number;
  limit?: number;
}

export interface NearestLiquidation {
  address?: string;
  coin: string;
  side: 'LONG' | 'SHORT';
  referencePx: number;
  liquidationPx: number;
  distancePct: number;
  riskTier: LiquidationRiskTier;
}

export interface RiskTierCounts {
  critical: number;
  warning: number;
  moderate: number;
  safe: number;
  none: number;
}

export interface WalletRiskSummary {
  address: string;
  network: 'mainnet' | 'testnet';
  accountValue: number;
  totalNotional: number;
  totalMarginUsed: number;
  withdrawable: number;
  marginUtilisationPct: number;
  effectiveLeverage: number;
  longNotional: number;
  shortNotional: number;
  netExposureUsd: number;
  netExposurePct: number;
  grossUnrealizedPnl: number;
  positionCount: number;
  longCount: number;
  shortCount: number;
  nearestLiquidation: NearestLiquidation | null;
  riskCounts: RiskTierCounts;
}

export interface CoinExposure {
  coin: string;
  grossNotional: number;
  netNotional: number;
  unrealizedPnl: number;
  positionCount: number;
}

export interface PortfolioRiskSummary {
  walletCount: number;
  totalAccountValue: number;
  totalNotional: number;
  totalMarginUsed: number;
  totalWithdrawable: number;
  marginUtilisationPct: number;
  effectiveLeverage: number;
  longNotional: number;
  shortNotional: number;
  netExposureUsd: number;
  netExposurePct: number;
  totalUnrealizedPnl: number;
  positionCount: number;
  longCount: number;
  shortCount: number;
  nearestLiquidation: NearestLiquidation | null;
  riskCounts: RiskTierCounts;
  topCoinsByNotional: CoinExposure[];
  wallets: WalletRiskSummary[];
}

function classifyRiskTier(distancePct: number | null): LiquidationRiskTier {
  if (distancePct === null || !Number.isFinite(distancePct)) return 'none';
  if (distancePct < 5) return 'critical';
  if (distancePct < 15) return 'warning';
  if (distancePct < 30) return 'moderate';
  return 'safe';
}

export function computeLiquidationBuffer(position: NormalizedPosition): LiquidationBuffer {
  const referencePx = position.markPx ?? position.entryPx;
  const liquidationPx = position.liquidationPx;

  if (
    referencePx === null ||
    liquidationPx === null ||
    !Number.isFinite(referencePx) ||
    !Number.isFinite(liquidationPx) ||
    referencePx <= 0 ||
    liquidationPx <= 0
  ) {
    return {
      referencePx,
      liquidationPx,
      distanceUsd: null,
      distancePct: null,
      riskTier: 'none',
    };
  }

  // Positive distance means price still has buffer before reaching liquidationPx.
  const signedDiff =
    position.side === 'LONG' ? referencePx - liquidationPx : liquidationPx - referencePx;
  const distancePct = (signedDiff / referencePx) * 100;
  const distanceUsd = Math.abs(referencePx - liquidationPx);

  return {
    referencePx,
    liquidationPx,
    distanceUsd,
    distancePct,
    riskTier: classifyRiskTier(distancePct),
  };
}

export function rankPositions(
  positions: readonly NormalizedPosition[],
  options: RankPositionsOptions = {},
): RankedPosition[] {
  const sortBy: PositionSortBy = options.sortBy ?? 'notional';
  const minNotional = options.minNotional ?? 0;

  const totalNotional = positions.reduce((sum, p) => sum + Math.abs(p.positionValue), 0);

  const filtered = positions
    .filter((p) => {
      if (options.side && p.side !== options.side) return false;
      if (Math.abs(p.positionValue) < minNotional) return false;
      return true;
    })
    .map((position) => ({
      position,
      notionalSharePct:
        totalNotional > 0 ? (Math.abs(position.positionValue) / totalNotional) * 100 : 0,
      liquidationBuffer: computeLiquidationBuffer(position),
    }));

  filtered.sort((a, b) => {
    switch (sortBy) {
      case 'pnl':
        return b.position.unrealizedPnl - a.position.unrealizedPnl;
      case 'roe':
        return b.position.returnOnEquityPct - a.position.returnOnEquityPct;
      case 'margin':
        return b.position.marginUsed - a.position.marginUsed;
      case 'liquidation-distance': {
        const da = a.liquidationBuffer.distancePct ?? Number.POSITIVE_INFINITY;
        const db = b.liquidationBuffer.distancePct ?? Number.POSITIVE_INFINITY;
        if (da !== db) return da - db;
        return Math.abs(b.position.positionValue) - Math.abs(a.position.positionValue);
      }
      case 'notional':
      default:
        return Math.abs(b.position.positionValue) - Math.abs(a.position.positionValue);
    }
  });

  const sliced =
    options.limit !== undefined && options.limit >= 0
      ? filtered.slice(0, options.limit)
      : filtered;

  return sliced.map((item, idx) => ({
    rank: idx + 1,
    position: item.position,
    notionalSharePct: item.notionalSharePct,
    liquidationBuffer: item.liquidationBuffer,
  }));
}

export function summariseWalletRisk(snapshot: WalletSnapshot): WalletRiskSummary {
  let longNotional = 0;
  let shortNotional = 0;
  let longCount = 0;
  let shortCount = 0;
  let grossUnrealizedPnl = 0;
  let nearestLiquidation: NearestLiquidation | null = null;

  const riskCounts: RiskTierCounts = {
    critical: 0,
    warning: 0,
    moderate: 0,
    safe: 0,
    none: 0,
  };

  for (const pos of snapshot.positions) {
    const absNotional = Math.abs(pos.positionValue);
    if (pos.side === 'LONG') {
      longNotional += absNotional;
      longCount++;
    } else {
      shortNotional += absNotional;
      shortCount++;
    }
    grossUnrealizedPnl += pos.unrealizedPnl;

    const buf = computeLiquidationBuffer(pos);
    riskCounts[buf.riskTier]++;

    if (
      buf.distancePct !== null &&
      buf.referencePx !== null &&
      buf.liquidationPx !== null &&
      (nearestLiquidation === null || buf.distancePct < nearestLiquidation.distancePct)
    ) {
      nearestLiquidation = {
        address: snapshot.address,
        coin: pos.coin,
        side: pos.side,
        referencePx: buf.referencePx,
        liquidationPx: buf.liquidationPx,
        distancePct: buf.distancePct,
        riskTier: buf.riskTier,
      };
    }
  }

  const computedNotional = longNotional + shortNotional;
  const effectiveTotalNotional = snapshot.totalNotional > 0 ? snapshot.totalNotional : computedNotional;
  const netExposureUsd = longNotional - shortNotional;
  const netExposurePct =
    computedNotional > 0 ? (netExposureUsd / computedNotional) * 100 : 0;
  const marginUtilisationPct =
    snapshot.accountValue > 0 ? (snapshot.totalMarginUsed / snapshot.accountValue) * 100 : 0;
  const effectiveLeverage =
    snapshot.accountValue > 0 ? effectiveTotalNotional / snapshot.accountValue : 0;

  return {
    address: snapshot.address,
    network: snapshot.network,
    accountValue: snapshot.accountValue,
    totalNotional: effectiveTotalNotional,
    totalMarginUsed: snapshot.totalMarginUsed,
    withdrawable: snapshot.withdrawable,
    marginUtilisationPct,
    effectiveLeverage,
    longNotional,
    shortNotional,
    netExposureUsd,
    netExposurePct,
    grossUnrealizedPnl,
    positionCount: snapshot.positions.length,
    longCount,
    shortCount,
    nearestLiquidation,
    riskCounts,
  };
}

export function aggregatePortfolioRisk(
  snapshots: readonly WalletSnapshot[],
): PortfolioRiskSummary {
  const wallets = snapshots.map((s) => summariseWalletRisk(s));

  let totalAccountValue = 0;
  let totalNotional = 0;
  let totalMarginUsed = 0;
  let totalWithdrawable = 0;
  let longNotional = 0;
  let shortNotional = 0;
  let totalUnrealizedPnl = 0;
  let positionCount = 0;
  let longCount = 0;
  let shortCount = 0;
  let nearestLiquidation: NearestLiquidation | null = null;

  const riskCounts: RiskTierCounts = {
    critical: 0,
    warning: 0,
    moderate: 0,
    safe: 0,
    none: 0,
  };

  for (const w of wallets) {
    totalAccountValue += w.accountValue;
    totalNotional += w.totalNotional;
    totalMarginUsed += w.totalMarginUsed;
    totalWithdrawable += w.withdrawable;
    longNotional += w.longNotional;
    shortNotional += w.shortNotional;
    totalUnrealizedPnl += w.grossUnrealizedPnl;
    positionCount += w.positionCount;
    longCount += w.longCount;
    shortCount += w.shortCount;
    riskCounts.critical += w.riskCounts.critical;
    riskCounts.warning += w.riskCounts.warning;
    riskCounts.moderate += w.riskCounts.moderate;
    riskCounts.safe += w.riskCounts.safe;
    riskCounts.none += w.riskCounts.none;

    if (
      w.nearestLiquidation !== null &&
      (nearestLiquidation === null ||
        w.nearestLiquidation.distancePct < nearestLiquidation.distancePct)
    ) {
      nearestLiquidation = w.nearestLiquidation;
    }
  }

  const coinMap = new Map<string, CoinExposure>();
  for (const snap of snapshots) {
    for (const pos of snap.positions) {
      const absNotional = Math.abs(pos.positionValue);
      const signed = pos.side === 'LONG' ? absNotional : -absNotional;
      const existing = coinMap.get(pos.coin);
      if (existing) {
        existing.grossNotional += absNotional;
        existing.netNotional += signed;
        existing.unrealizedPnl += pos.unrealizedPnl;
        existing.positionCount += 1;
      } else {
        coinMap.set(pos.coin, {
          coin: pos.coin,
          grossNotional: absNotional,
          netNotional: signed,
          unrealizedPnl: pos.unrealizedPnl,
          positionCount: 1,
        });
      }
    }
  }

  const topCoinsByNotional = [...coinMap.values()].sort(
    (a, b) => b.grossNotional - a.grossNotional,
  );

  const grossDirectionalNotional = longNotional + shortNotional;
  const netExposureUsd = longNotional - shortNotional;
  const netExposurePct =
    grossDirectionalNotional > 0 ? (netExposureUsd / grossDirectionalNotional) * 100 : 0;
  const marginUtilisationPct =
    totalAccountValue > 0 ? (totalMarginUsed / totalAccountValue) * 100 : 0;
  const effectiveLeverage =
    totalAccountValue > 0 ? totalNotional / totalAccountValue : 0;

  return {
    walletCount: wallets.length,
    totalAccountValue,
    totalNotional,
    totalMarginUsed,
    totalWithdrawable,
    marginUtilisationPct,
    effectiveLeverage,
    longNotional,
    shortNotional,
    netExposureUsd,
    netExposurePct,
    totalUnrealizedPnl,
    positionCount,
    longCount,
    shortCount,
    nearestLiquidation,
    riskCounts,
    topCoinsByNotional,
    wallets,
  };
}
