import type { PortfolioRiskSummary, WalletRiskSummary } from './analytics.js';
import type { WalletSnapshot } from './client.js';

const MAX_TABLE_ORDERS = 25;

function displayCoin(snapshot: WalletSnapshot, coin: string): string {
  return snapshot.spotPairNames?.[coin] ?? coin;
}

function fmtUsd(value: number | null): string {
  if (value === null) return '-';
  const sign = value < 0 ? '-' : '';
  return `${sign}$${Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPrice(value: number | null): string {
  if (value === null) return '-';
  if (value >= 1000) return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (value >= 1) return value.toFixed(4);
  return value.toPrecision(5);
}

function fmtSize(value: number): string {
  if (value >= 1000) return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (value >= 1) return value.toFixed(4);
  return value.toPrecision(4);
}

function renderTable(headers: string[], rows: string[][]): string {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)),
  );
  const sep = widths.map((w) => '-'.repeat(w)).join('  ');
  const formatRow = (row: string[]) =>
    row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join('  ');

  return [formatRow(headers), sep, ...rows.map(formatRow)].join('\n');
}

export function formatSnapshotTable(snapshot: WalletSnapshot): string {
  const lines: string[] = [];
  lines.push(`Wallet: ${snapshot.address} (${snapshot.network}) | ${snapshot.fetchedAt}`);
  lines.push(
    `Account Value: ${fmtUsd(snapshot.accountValue)} | Notional: ${fmtUsd(snapshot.totalNotional)} | Margin Used: ${fmtUsd(snapshot.totalMarginUsed)} | Withdrawable: ${fmtUsd(snapshot.withdrawable)}`,
  );

  const dexAccounts = snapshot.dexAccounts ?? [];
  if (dexAccounts.length > 1) {
    const parts = dexAccounts.map(
      (d) => `${d.dex || 'default'} ${fmtUsd(d.accountValue)} (margin ${fmtUsd(d.totalMarginUsed)})`,
    );
    lines.push(`  By perp DEX: ${parts.join(' | ')}`);
  }

  lines.push('');
  lines.push(`Perpetual Positions (${snapshot.positions.length})`);
  if (snapshot.positions.length === 0) {
    lines.push('  No open perpetual positions.');
  } else {
    const rows = snapshot.positions.map((p) => [
      p.coin,
      p.side,
      fmtSize(p.size),
      fmtPrice(p.entryPx),
      fmtPrice(p.markPx),
      fmtUsd(p.positionValue),
      fmtUsd(p.unrealizedPnl),
      `${p.returnOnEquityPct.toFixed(2)}%`,
      p.leverage,
      fmtPrice(p.liquidationPx),
    ]);
    lines.push(
      renderTable(
        ['Coin', 'Side', 'Size', 'Entry', 'Mark', 'Notional', 'Unrealised PnL', 'ROE', 'Leverage', 'Liq Px'],
        rows,
      ),
    );
  }

  if (snapshot.openOrders) {
    lines.push('');
    lines.push(`Open Orders (${snapshot.openOrders.length})`);
    if (snapshot.openOrders.length === 0) {
      lines.push('  No open orders.');
    } else {
      const rows = snapshot.openOrders.slice(0, MAX_TABLE_ORDERS).map((o) => [
        String(o.oid),
        displayCoin(snapshot, o.coin),
        o.side === 'B' ? 'BUY' : 'SELL',
        o.sz,
        o.limitPx,
        new Date(o.timestamp).toISOString(),
      ]);
      lines.push(renderTable(['OID', 'Coin', 'Side', 'Size', 'Limit Px', 'Time (UTC)'], rows));
      if (snapshot.openOrders.length > MAX_TABLE_ORDERS) {
        lines.push(
          `  Showing the ${MAX_TABLE_ORDERS} most recent of ${snapshot.openOrders.length} open orders. Use --format json for all of them.`,
        );
      }
    }
  }

  if (snapshot.spotBalances) {
    lines.push('');
    lines.push(`Spot Balances (${snapshot.spotBalances.length})`);
    if (snapshot.spotBalances.length === 0) {
      lines.push('  No non-zero spot balances.');
    } else {
      const rows = snapshot.spotBalances.map((b) => [b.coin, b.total, b.hold]);
      lines.push(renderTable(['Coin', 'Total', 'On Hold'], rows));
    }
  }

  if (snapshot.vaultDeposits) {
    lines.push('');
    lines.push(`Vault Deposits (${snapshot.vaultDeposits.length})`);
    if (snapshot.vaultDeposits.length === 0) {
      lines.push('  No active vault deposits.');
    } else {
      const rows = snapshot.vaultDeposits.map((v) => [v.vaultAddress, fmtUsd(Number(v.equity))]);
      lines.push(renderTable(['Vault Address', 'Equity'], rows));
    }
  }

  if (snapshot.recentFills) {
    lines.push('');
    lines.push(`Recent Fills (${snapshot.recentFills.length})`);
    if (snapshot.recentFills.length === 0) {
      lines.push('  No recent fills.');
    } else {
      const rows = snapshot.recentFills.map((f) => [
        new Date(f.time).toISOString(),
        displayCoin(snapshot, f.coin),
        f.dir || (f.side === 'B' ? 'BUY' : 'SELL'),
        f.sz,
        f.px,
        fmtUsd(Number(f.closedPnl)),
      ]);
      lines.push(renderTable(['Time (UTC)', 'Coin', 'Direction', 'Size', 'Price', 'Closed PnL'], rows));
    }
  }

  return lines.join('\n');
}

export function formatRiskSummaryTable(risk: WalletRiskSummary): string {
  const lines: string[] = [];
  lines.push('');
  lines.push('Risk & Exposure Summary');
  lines.push(
    `  Margin Utilisation: ${risk.marginUtilisationPct.toFixed(2)}% | Effective Leverage: ${risk.effectiveLeverage.toFixed(2)}x | Unrealised PnL: ${fmtUsd(risk.grossUnrealizedPnl)}`,
  );
  lines.push(
    `  Long: ${fmtUsd(risk.longNotional)} (${risk.longCount}) | Short: ${fmtUsd(risk.shortNotional)} (${risk.shortCount}) | Net Exposure: ${fmtUsd(risk.netExposureUsd)} (${risk.netExposurePct.toFixed(1)}%)`,
  );
  if (risk.nearestLiquidation) {
    const nl = risk.nearestLiquidation;
    lines.push(
      `  Nearest Liquidation: ${nl.coin} ${nl.side} (${nl.distancePct.toFixed(2)}% buffer, tier: ${nl.riskTier}, liq: ${fmtPrice(nl.liquidationPx)})`,
    );
  } else {
    lines.push('  Nearest Liquidation: none');
  }
  lines.push(
    `  Risk Tiers: critical=${risk.riskCounts.critical}, warning=${risk.riskCounts.warning}, moderate=${risk.riskCounts.moderate}, safe=${risk.riskCounts.safe}, none=${risk.riskCounts.none}`,
  );
  return lines.join('\n');
}

export function formatPortfolioRiskTable(portfolio: PortfolioRiskSummary): string {
  const lines: string[] = [];
  lines.push(`Portfolio Risk Summary (${portfolio.walletCount} wallets, ${portfolio.positionCount} positions)`);
  lines.push(
    `Total Equity: ${fmtUsd(portfolio.totalAccountValue)} | Total Notional: ${fmtUsd(portfolio.totalNotional)} | Margin Utilisation: ${portfolio.marginUtilisationPct.toFixed(2)}% | Effective Leverage: ${portfolio.effectiveLeverage.toFixed(2)}x`,
  );
  lines.push(
    `Long: ${fmtUsd(portfolio.longNotional)} (${portfolio.longCount}) | Short: ${fmtUsd(portfolio.shortNotional)} (${portfolio.shortCount}) | Net Exposure: ${fmtUsd(portfolio.netExposureUsd)} (${portfolio.netExposurePct.toFixed(1)}%) | Unrealised PnL: ${fmtUsd(portfolio.totalUnrealizedPnl)}`,
  );
  if (portfolio.nearestLiquidation) {
    const nl = portfolio.nearestLiquidation;
    lines.push(
      `Nearest Liquidation: ${nl.coin} ${nl.side} on ${nl.address ?? 'wallet'} (${nl.distancePct.toFixed(2)}% buffer, tier: ${nl.riskTier})`,
    );
  }
  if (portfolio.topCoinsByNotional.length > 0) {
    lines.push('');
    lines.push('Top Coins by Gross Notional');
    const rows = portfolio.topCoinsByNotional.slice(0, 10).map((c) => [
      c.coin,
      String(c.positionCount),
      fmtUsd(c.grossNotional),
      fmtUsd(c.netNotional),
      fmtUsd(c.unrealizedPnl),
    ]);
    lines.push(renderTable(['Coin', 'Positions', 'Gross Notional', 'Net Notional', 'Unrealised PnL'], rows));
  }
  return lines.join('\n');
}

export function formatRiskSummaryCsv(summaries: readonly WalletRiskSummary[]): string {
  const header =
    'address,network,account_value,total_notional,total_margin_used,margin_utilisation_pct,effective_leverage,long_notional,short_notional,net_exposure_usd,net_exposure_pct,gross_unrealized_pnl,position_count,nearest_liq_coin,nearest_liq_distance_pct,nearest_liq_tier';
  const rows: string[] = [header];
  for (const r of summaries) {
    rows.push(
      [
        r.address,
        r.network,
        r.accountValue.toFixed(2),
        r.totalNotional.toFixed(2),
        r.totalMarginUsed.toFixed(2),
        r.marginUtilisationPct.toFixed(4),
        r.effectiveLeverage.toFixed(4),
        r.longNotional.toFixed(2),
        r.shortNotional.toFixed(2),
        r.netExposureUsd.toFixed(2),
        r.netExposurePct.toFixed(4),
        r.grossUnrealizedPnl.toFixed(2),
        r.positionCount,
        r.nearestLiquidation?.coin ?? '',
        r.nearestLiquidation ? r.nearestLiquidation.distancePct.toFixed(4) : '',
        r.nearestLiquidation?.riskTier ?? '',
      ].join(','),
    );
  }
  return rows.join('\n');
}

export function formatSnapshotsCsv(snapshots: WalletSnapshot[]): string {
  const header = 'address,network,fetched_at,coin,side,size,entry_px,mark_px,position_value,unrealized_pnl,roe_pct,leverage,margin_used,liquidation_px';
  const rows: string[] = [header];
  for (const s of snapshots) {
    for (const p of s.positions) {
      rows.push([
        s.address,
        s.network,
        s.fetchedAt,
        p.coin,
        p.side,
        p.size,
        p.entryPx ?? '',
        p.markPx ?? '',
        p.positionValue,
        p.unrealizedPnl,
        p.returnOnEquityPct.toFixed(4),
        p.leverage,
        p.marginUsed,
        p.liquidationPx ?? '',
      ].join(','));
    }
  }
  return rows.join('\n');
}
