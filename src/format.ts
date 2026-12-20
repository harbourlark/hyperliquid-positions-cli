import type { WalletSnapshot } from './client.js';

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
      const rows = snapshot.openOrders.slice(0, 25).map((o) => [
        String(o.oid),
        o.coin,
        o.side === 'B' ? 'BUY' : 'SELL',
        o.sz,
        o.limitPx,
        new Date(o.timestamp).toISOString(),
      ]);
      lines.push(renderTable(['OID', 'Coin', 'Side', 'Size', 'Limit Px', 'Time (UTC)'], rows));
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
        f.coin,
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
