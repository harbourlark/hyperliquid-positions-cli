import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  aggregatePortfolioRisk,
  computeLiquidationBuffer,
  rankPositions,
  summariseWalletRisk,
} from '../dist/analytics.js';
import { parseArgs } from '../dist/cli.js';
import {
  formatPortfolioRiskTable,
  formatRiskSummaryCsv,
  formatRiskSummaryTable,
} from '../dist/format.js';

const WALLET_A = '0x1111111111111111111111111111111111111111';
const WALLET_B = '0x2222222222222222222222222222222222222222';

const sampleSnapshotA = {
  address: WALLET_A,
  fetchedAt: '2026-12-22T01:00:00.000Z',
  network: 'mainnet',
  accountValue: 10000,
  totalNotional: 35000,
  totalMarginUsed: 3500,
  withdrawable: 6500,
  positions: [
    {
      coin: 'BTC',
      side: 'LONG',
      size: 0.25,
      entryPx: 98000,
      markPx: 100000,
      positionValue: 25000,
      unrealizedPnl: 500,
      returnOnEquityPct: 20,
      leverage: '10x cross',
      marginUsed: 2500,
      liquidationPx: 96000, // 4% buffer -> critical
    },
    {
      coin: 'ETH',
      side: 'SHORT',
      size: 3,
      entryPx: 3400,
      markPx: 3333.33,
      positionValue: 10000,
      unrealizedPnl: 200,
      returnOnEquityPct: 20,
      leverage: '10x cross',
      marginUsed: 1000,
      liquidationPx: 3733.33, // 12% buffer -> warning
    },
  ],
};

const sampleSnapshotB = {
  address: WALLET_B,
  fetchedAt: '2026-12-22T01:00:00.000Z',
  network: 'mainnet',
  accountValue: 20000,
  totalNotional: 15000,
  totalMarginUsed: 3000,
  withdrawable: 17000,
  positions: [
    {
      coin: 'BTC',
      side: 'SHORT',
      size: 0.1,
      entryPx: 101000,
      markPx: 100000,
      positionValue: 10000,
      unrealizedPnl: 100,
      returnOnEquityPct: 5,
      leverage: '5x isolated',
      marginUsed: 2000,
      liquidationPx: 140000, // 40% buffer -> safe
    },
    {
      coin: 'SOL',
      side: 'LONG',
      size: 25,
      entryPx: 200,
      markPx: 200,
      positionValue: 5000,
      unrealizedPnl: 0,
      returnOnEquityPct: 0,
      leverage: '5x cross',
      marginUsed: 1000,
      liquidationPx: null, // none
    },
  ],
};

describe('hyperliquid-positions-cli/analytics', () => {
  it('computes signed liquidation buffer and risk tiers for longs and shorts', () => {
    const longBuf = computeLiquidationBuffer(sampleSnapshotA.positions[0]);
    assert.equal(longBuf.distanceUsd, 4000);
    assert.ok(Math.abs(longBuf.distancePct - 4) < 1e-6);
    assert.equal(longBuf.riskTier, 'critical');

    const shortBuf = computeLiquidationBuffer(sampleSnapshotA.positions[1]);
    assert.ok(Math.abs(shortBuf.distancePct - 12.000012) < 1e-3);
    assert.equal(shortBuf.riskTier, 'warning');

    const safeBuf = computeLiquidationBuffer(sampleSnapshotB.positions[0]);
    assert.equal(safeBuf.distancePct, 40);
    assert.equal(safeBuf.riskTier, 'safe');

    const nullBuf = computeLiquidationBuffer(sampleSnapshotB.positions[1]);
    assert.equal(nullBuf.distancePct, null);
    assert.equal(nullBuf.riskTier, 'none');
  });

  it('falls back to entryPx when markPx is null', () => {
    const buf = computeLiquidationBuffer({
      ...sampleSnapshotA.positions[0],
      markPx: null,
      entryPx: 100000,
      liquidationPx: 80000,
    });
    assert.equal(buf.referencePx, 100000);
    assert.equal(buf.distancePct, 20);
    assert.equal(buf.riskTier, 'moderate');
  });

  it('ranks positions by notional, liquidation distance, side, and minNotional', () => {
    const byNotional = rankPositions(sampleSnapshotA.positions);
    assert.equal(byNotional[0].position.coin, 'BTC');
    assert.equal(byNotional[0].rank, 1);
    assert.ok(Math.abs(byNotional[0].notionalSharePct - (25000 / 35000) * 100) < 1e-6);

    const byLiq = rankPositions(
      [...sampleSnapshotB.positions, ...sampleSnapshotA.positions],
      { sortBy: 'liquidation-distance', limit: 2 },
    );
    assert.equal(byLiq.length, 2);
    assert.equal(byLiq[0].position.coin, 'BTC');
    assert.equal(byLiq[0].liquidationBuffer.riskTier, 'critical');
    assert.equal(byLiq[1].position.coin, 'ETH');

    const shortsOnly = rankPositions(sampleSnapshotA.positions, {
      side: 'SHORT',
      minNotional: 5000,
    });
    assert.equal(shortsOnly.length, 1);
    assert.equal(shortsOnly[0].position.coin, 'ETH');
  });

  it('summarises single-wallet risk metrics accurately', () => {
    const risk = summariseWalletRisk(sampleSnapshotA);
    assert.equal(risk.marginUtilisationPct, 35);
    assert.equal(risk.effectiveLeverage, 3.5);
    assert.equal(risk.longNotional, 25000);
    assert.equal(risk.shortNotional, 10000);
    assert.equal(risk.netExposureUsd, 15000);
    assert.equal(risk.grossUnrealizedPnl, 700);
    assert.equal(risk.nearestLiquidation.coin, 'BTC');
    assert.equal(risk.nearestLiquidation.riskTier, 'critical');
    assert.deepEqual(risk.riskCounts, {
      critical: 1,
      warning: 1,
      moderate: 0,
      safe: 0,
      none: 0,
    });
  });

  it('handles zero-equity empty wallet snapshots cleanly', () => {
    const empty = summariseWalletRisk({
      address: WALLET_A,
      fetchedAt: '2026-12-22T01:00:00.000Z',
      network: 'testnet',
      accountValue: 0,
      totalNotional: 0,
      totalMarginUsed: 0,
      withdrawable: 0,
      positions: [],
    });
    assert.equal(empty.marginUtilisationPct, 0);
    assert.equal(empty.effectiveLeverage, 0);
    assert.equal(empty.netExposurePct, 0);
    assert.equal(empty.nearestLiquidation, null);
  });

  it('aggregates multi-wallet portfolio risk and coin exposure', () => {
    const portfolio = aggregatePortfolioRisk([sampleSnapshotA, sampleSnapshotB]);
    assert.equal(portfolio.walletCount, 2);
    assert.equal(portfolio.totalAccountValue, 30000);
    assert.equal(portfolio.totalNotional, 50000);
    assert.equal(portfolio.totalMarginUsed, 6500);
    assert.equal(portfolio.longNotional, 30000);
    assert.equal(portfolio.shortNotional, 20000);
    assert.equal(portfolio.netExposureUsd, 10000);
    assert.equal(portfolio.totalUnrealizedPnl, 800);
    assert.equal(portfolio.nearestLiquidation.address, WALLET_A);
    assert.equal(portfolio.nearestLiquidation.coin, 'BTC');
    assert.equal(portfolio.topCoinsByNotional[0].coin, 'BTC');
    assert.equal(portfolio.topCoinsByNotional[0].grossNotional, 35000);
    assert.equal(portfolio.topCoinsByNotional[0].netNotional, 15000);
    assert.equal(portfolio.topCoinsByNotional[0].positionCount, 2);
  });

  it('parses --risk CLI flag and renders risk formatters', () => {
    const parsed = parseArgs([WALLET_A, '--risk', '--format', 'json']);
    assert.equal(parsed.risk, true);
    assert.equal(parsed.format, 'json');
    assert.deepEqual(parsed.addresses, [WALLET_A]);

    const riskA = summariseWalletRisk(sampleSnapshotA);
    const portfolio = aggregatePortfolioRisk([sampleSnapshotA, sampleSnapshotB]);
    assert.ok(formatRiskSummaryTable(riskA).includes('Margin Utilisation: 35.00%'));
    assert.ok(formatPortfolioRiskTable(portfolio).includes('Top Coins by Gross Notional'));
    const csv = formatRiskSummaryCsv([riskA]);
    assert.ok(csv.startsWith('address,network,account_value,'));
    assert.ok(csv.includes(WALLET_A));
  });
});
