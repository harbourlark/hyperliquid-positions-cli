import type { WalletSnapshot } from './client.js';

export interface ScenarioPosition {
  coin: string;
  dex: string;
  side: 'LONG' | 'SHORT';
  size: number;
  changePct: number;
  currentPrice: number | null;
  scenarioPrice: number | null;
  pnlChange: number | null;
  scenarioUnrealizedPnl: number | null;
  liquidationPx: number | null;
  reachesReportedLiquidationPrice: boolean | null;
}

export interface WalletScenarioReport {
  address: string;
  network: WalletSnapshot['network'];
  fetchedAt: string;
  scenarios: Array<{
    changePct: number;
    dexes: Array<{
      dex: string;
      positionCount: number;
      missingPriceCount: number;
      pnlChange: number | null;
      reachesReportedLiquidationPrice: number;
    }>;
    positions: ScenarioPosition[];
  }>;
}

export function parseScenarios(input: string): number[] {
  const parts = input.split(',').map((part) => part.trim());
  if (parts.length < 1 || parts.length > 20) {
    throw new Error('--scenario requires between 1 and 20 percentage changes.');
  }
  const values: number[] = [];
  for (const part of parts) {
    if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(part)) {
      throw new Error('--scenario requires comma-separated percentage changes, for example --scenario=-10,0,10.');
    }
    const value = Number(part);
    if (!Number.isFinite(value) || value < -100) {
      throw new Error('--scenario percentages must be finite and cannot be below -100.');
    }
    if (!values.includes(value)) values.push(value);
  }
  return values;
}

/** Calculate hypothetical linear price changes for selected perpetual positions. */
export function calculatePositionScenarios(
  snapshot: WalletSnapshot,
  changes: readonly number[],
): WalletScenarioReport {
  const percentages = parseScenarios(changes.join(','));
  return {
    address: snapshot.address,
    network: snapshot.network,
    fetchedAt: snapshot.fetchedAt,
    scenarios: percentages.map((changePct) => {
      const positions = snapshot.positions.map((p): ScenarioPosition => {
        const dex = p.coin.includes(':') ? p.coin.split(':')[0]! : 'default';
        const size = Math.abs(p.size);
        const derived = size > 0 && p.positionValue > 0 ? p.positionValue / size : null;
        const candidate = derived ?? p.markPx;
        const currentPrice = candidate !== null && Number.isFinite(candidate) && candidate > 0 ? candidate : null;
        const scenarioPrice = currentPrice === null ? null : currentPrice * (1 + changePct / 100);
        const pnlChange = currentPrice === null || scenarioPrice === null
          ? null
          : (scenarioPrice - currentPrice) * size * (p.side === 'LONG' ? 1 : -1);
        if ((scenarioPrice !== null && !Number.isFinite(scenarioPrice)) ||
            (pnlChange !== null && !Number.isFinite(pnlChange))) {
          throw new Error('The requested scenario is too large to calculate for ' + p.coin + '.');
        }
        return {
          coin: p.coin,
          dex,
          side: p.side,
          size,
          changePct,
          currentPrice,
          scenarioPrice,
          pnlChange,
          scenarioUnrealizedPnl: pnlChange === null ? null : p.unrealizedPnl + pnlChange,
          liquidationPx: p.liquidationPx,
          reachesReportedLiquidationPrice:
            scenarioPrice === null || p.liquidationPx === null || p.liquidationPx <= 0
              ? null
              : p.side === 'LONG' ? scenarioPrice <= p.liquidationPx : scenarioPrice >= p.liquidationPx,
        };
      });
      const groups = new Map<string, ScenarioPosition[]>();
      for (const p of positions) {
        const group = groups.get(p.dex) ?? [];
        group.push(p);
        groups.set(p.dex, group);
      }
      const dexes = [...groups].map(([dex, group]) => {
        const missingPriceCount = group.filter((p) => p.pnlChange === null).length;
        return {
          dex,
          positionCount: group.length,
          missingPriceCount,
          pnlChange: missingPriceCount > 0 ? null : group.reduce((sum, p) => sum + (p.pnlChange ?? 0), 0),
          reachesReportedLiquidationPrice: group.filter((p) => p.reachesReportedLiquidationPrice === true).length,
        };
      });
      return { changePct, dexes, positions };
    }),
  };
}

function number(value: number | null, digits = 2): string {
  return value === null ? 'n/a' : value.toFixed(digits);
}

function csv(value: string | number | boolean | null): string {
  if (value === null) return '';
  const s = String(value);
  return /[",\r\n]/.test(s) ? '"' + s.split('"').join('""') + '"' : s;
}

export function formatPositionScenarios(
  reports: readonly WalletScenarioReport[],
  format: 'table' | 'json' | 'csv',
): string {
  if (format === 'json') {
    return JSON.stringify(reports.length === 1 ? reports[0] : reports, null, 2);
  }
  if (format === 'csv') {
    const lines = [[
      'network', 'address', 'fetched_at', 'dex', 'coin', 'side', 'size',
      'change_pct', 'current_price', 'scenario_price', 'pnl_change',
      'scenario_unrealized_pnl', 'reported_liquidation_price', 'reaches_reported_liquidation_price',
    ].join(',')];
    for (const report of reports) {
      for (const scenario of report.scenarios) {
        for (const p of scenario.positions) {
          lines.push([
            report.network, report.address, report.fetchedAt, p.dex, p.coin, p.side, p.size,
            p.changePct, p.currentPrice, p.scenarioPrice, p.pnlChange,
            p.scenarioUnrealizedPnl, p.liquidationPx, p.reachesReportedLiquidationPrice,
          ].map(csv).join(','));
        }
      }
    }
    return lines.join('\n');
  }
  return reports.map((report) => {
    const rows: string[][] = [[
      'DEX', 'Market', 'Side', 'Change %', 'Current price', 'Scenario price', 'PnL change', 'Reported liquidation',
    ]];
    for (const scenario of report.scenarios) {
      for (const p of scenario.positions) {
        const precision = p.currentPrice !== null && p.currentPrice < 1 ? 8 : 4;
        rows.push([
          p.dex, p.coin, p.side, String(p.changePct), number(p.currentPrice, precision),
          number(p.scenarioPrice, precision), number(p.pnlChange),
          p.reachesReportedLiquidationPrice === null ? 'n/a' :
            p.reachesReportedLiquidationPrice ? 'reached' : 'not reached',
        ]);
      }
    }
    const widths = rows[0]!.map((_, i) => Math.max(...rows.map((row) => row[i]!.length)));
    const lines = ['Hypothetical price scenarios for ' + report.address + ' (' + report.network + ')'];
    if (rows.length === 1) lines.push('No matching positions.');
    else lines.push(...rows.map((row) => row.map((cell, i) => cell.padEnd(widths[i]!)).join('  ').trimEnd()));
    for (const scenario of report.scenarios) {
      for (const dex of scenario.dexes) {
        lines.push('Change ' + scenario.changePct + '%, ' + dex + ': PnL change ' + number(dex.pnlChange) +
          (dex.missingPriceCount ? ' (' + dex.missingPriceCount + ' positions without a current price)' : ''));
      }
    }
    lines.push('Estimates assume unchanged position sizes and exclude trading costs and funding. Liquidation prices can change.');
    return lines.join('\n');
  }).join('\n\n');
}
