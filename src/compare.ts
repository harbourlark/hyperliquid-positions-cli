import { readFileSync } from 'node:fs';
import type { NormalizedPosition, WalletSnapshot } from './client.js';
import { isValidEvmAddress } from './validation.js';

export type PositionRelation = 'same-side' | 'opposite-side' | 'reference-only' | 'other-only';

export interface ComparedPosition {
  coin: string;
  dex: string;
  relation: PositionRelation;
  referenceSide: NormalizedPosition['side'] | null;
  otherSide: NormalizedPosition['side'] | null;
  /** Positive for long positions, negative for short positions, zero when absent. */
  referenceSignedSize: number;
  otherSignedSize: number;
  signedSizeDifference: number;
  referenceNotional: number;
  otherNotional: number;
  /** Share of the wallet's selected positions by gross notional, in percent. */
  referenceWeightPct: number;
  otherWeightPct: number;
  referenceEntryPx: number | null;
  otherEntryPx: number | null;
}

export interface WalletComparison {
  network: WalletSnapshot['network'];
  reference: Pick<WalletSnapshot, 'address' | 'fetchedAt' | 'accountValue'>;
  other: Pick<WalletSnapshot, 'address' | 'fetchedAt' | 'accountValue'>;
  sharedMarketCount: number;
  unionMarketCount: number;
  sameSideCount: number;
  oppositeSideCount: number;
  referenceOnlyCount: number;
  otherOnlyCount: number;
  /** Shared markets divided by all markets held by either wallet, in percent. */
  marketOverlapPct: number | null;
  /** Shared weight of positions on the same side, in percent from 0 to 100. */
  directionalSimilarityPct: number | null;
  positions: ComparedPosition[];
}

function positionsByCoin(snapshot: WalletSnapshot): Map<string, NormalizedPosition> {
  const result = new Map<string, NormalizedPosition>();
  for (const p of snapshot.positions) {
    if (result.has(p.coin)) {
      throw new Error('Duplicate position for ' + p.coin + ' in wallet ' + snapshot.address + '.');
    }
    if (p.size !== 0) result.set(p.coin, p);
  }
  return result;
}

function summary(snapshot: WalletSnapshot): WalletComparison['reference'] {
  return { address: snapshot.address, fetchedAt: snapshot.fetchedAt, accountValue: snapshot.accountValue };
}

function signed(p: NormalizedPosition | undefined): number {
  return p ? Math.abs(p.size) * (p.side === 'LONG' ? 1 : -1) : 0;
}

function gross(positions: Map<string, NormalizedPosition>): number {
  let total = 0;
  for (const p of positions.values()) total += p.positionValue;
  return total;
}

/** Compare every wallet with the first wallet, preserving separate HIP-3 markets. */
export function compareWalletPositions(snapshots: readonly WalletSnapshot[]): WalletComparison[] {
  if (snapshots.length < 2) throw new Error('--compare requires at least two different wallets.');
  const first = snapshots[0]!;
  const seen = new Set<string>();
  for (const snapshot of snapshots) {
    const address = snapshot.address.toLowerCase();
    if (seen.has(address)) throw new Error('Duplicate wallet in comparison: ' + snapshot.address + '.');
    seen.add(address);
    if (snapshot.network !== first.network) {
      throw new Error('Cannot compare wallets from different Hyperliquid networks.');
    }
  }
  const reference = positionsByCoin(first);
  const referenceGross = gross(reference);
  return snapshots.slice(1).map((snapshot) => {
    const other = positionsByCoin(snapshot);
    const otherGross = gross(other);
    const coins = new Set([...reference.keys(), ...other.keys()]);
    const positions: ComparedPosition[] = [...coins].map((coin) => {
      const a = reference.get(coin);
      const b = other.get(coin);
      const relation: PositionRelation = !a ? 'other-only' : !b ? 'reference-only' :
        a.side === b.side ? 'same-side' : 'opposite-side';
      return {
        coin,
        dex: coin.includes(':') ? coin.split(':')[0]! : 'default',
        relation,
        referenceSide: a?.side ?? null,
        otherSide: b?.side ?? null,
        referenceSignedSize: signed(a),
        otherSignedSize: signed(b),
        signedSizeDifference: signed(b) - signed(a),
        referenceNotional: a?.positionValue ?? 0,
        otherNotional: b?.positionValue ?? 0,
        referenceWeightPct: a && referenceGross > 0 ? a.positionValue / referenceGross * 100 : 0,
        otherWeightPct: b && otherGross > 0 ? b.positionValue / otherGross * 100 : 0,
        referenceEntryPx: a?.entryPx ?? null,
        otherEntryPx: b?.entryPx ?? null,
      };
    });
    positions.sort((a, b) =>
      (b.referenceNotional + b.otherNotional) - (a.referenceNotional + a.otherNotional) ||
      a.coin.localeCompare(b.coin));
    const count = (relation: PositionRelation): number => positions.filter((p) => p.relation === relation).length;
    const sameSideCount = count('same-side');
    const oppositeSideCount = count('opposite-side');
    const sharedMarketCount = sameSideCount + oppositeSideCount;
    return {
      network: first.network,
      reference: summary(first),
      other: summary(snapshot),
      sharedMarketCount,
      unionMarketCount: positions.length,
      sameSideCount,
      oppositeSideCount,
      referenceOnlyCount: count('reference-only'),
      otherOnlyCount: count('other-only'),
      marketOverlapPct: positions.length ? sharedMarketCount / positions.length * 100 : null,
      directionalSimilarityPct: referenceGross > 0 && otherGross > 0
        ? positions.filter((p) => p.relation === 'same-side')
          .reduce((sum, p) => sum + Math.min(p.referenceWeightPct, p.otherWeightPct), 0)
        : null,
      positions,
    };
  });
}

type Obj = Record<string, unknown>;
function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validateSnapshot(value: unknown, file: string): WalletSnapshot {
  const fail = (detail: string): never => {
    throw new Error('Invalid saved wallet snapshot in ' + file + ': ' + detail + '.');
  };
  if (!isObj(value)) return fail('expected an object');
  if (typeof value.address !== 'string' || !isValidEvmAddress(value.address)) fail('invalid wallet address');
  if (value.network !== 'mainnet' && value.network !== 'testnet') fail('invalid network');
  if (typeof value.fetchedAt !== 'string' || !Number.isFinite(Date.parse(value.fetchedAt))) fail('invalid fetchedAt');
  for (const key of ['accountValue', 'totalNotional', 'totalMarginUsed', 'withdrawable']) {
    if (!finite(value[key])) fail(key + ' must be a finite number');
  }
  if (!Array.isArray(value.positions)) return fail('positions must be an array');
  const coins = new Set<string>();
  for (const p of value.positions as unknown[]) {
    if (!isObj(p)) return fail('invalid position');
    if (typeof p.coin !== 'string' || p.coin.length === 0) return fail('invalid position market');
    if (coins.has(p.coin)) fail('duplicate market ' + p.coin);
    coins.add(p.coin);
    if (p.side !== 'LONG' && p.side !== 'SHORT') fail('invalid side for ' + p.coin);
    for (const key of ['size', 'positionValue', 'unrealizedPnl', 'returnOnEquityPct', 'marginUsed']) {
      if (!finite(p[key])) fail(key + ' must be a finite number for ' + p.coin);
    }
    if ((p.size as number) < 0 || (p.positionValue as number) < 0) fail('negative size or value for ' + p.coin);
    for (const key of ['entryPx', 'markPx', 'liquidationPx']) {
      if (p[key] !== null && !finite(p[key])) fail(key + ' must be a number or null for ' + p.coin);
    }
    if (typeof p.leverage !== 'string') fail('invalid leverage for ' + p.coin);
  }
  return value as unknown as WalletSnapshot;
}

/** Read JSON exports, including risk exports, without making network requests. */
export function loadSavedWalletSnapshots(files: readonly string[]): WalletSnapshot[] {
  const result: WalletSnapshot[] = [];
  for (const file of files) {
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    } catch (error) {
      throw new Error('Cannot read saved wallet snapshots from ' + file + ': ' +
        (error instanceof Error ? error.message : String(error)));
    }
    const values = isObj(data) && Array.isArray(data.snapshots) ? data.snapshots :
      isObj(data) && 'snapshot' in data ? [data.snapshot] :
      Array.isArray(data) ? data : [data];
    if (values.length === 0) throw new Error('No wallet snapshots found in ' + file + '.');
    for (const value of values as unknown[]) result.push(validateSnapshot(value, file));
  }
  return result;
}

type CsvValue = string | number | null;
function csv(value: CsvValue): string {
  if (value === null) return '';
  const s = String(value);
  return /[",\r\n]/.test(s) ? '"' + s.split('"').join('""') + '"' : s;
}
function n(value: number | null, digits = 2): string {
  return value === null ? 'n/a' : value.toFixed(digits);
}

export function formatWalletComparisons(
  reports: readonly WalletComparison[],
  format: 'table' | 'json' | 'csv',
): string {
  if (format === 'json') return JSON.stringify(reports.length === 1 ? reports[0] : reports, null, 2);
  if (format === 'csv') {
    const lines = [[
      'network', 'reference_address', 'other_address', 'reference_fetched_at', 'other_fetched_at',
      'market_overlap_pct', 'directional_similarity_pct', 'dex', 'coin', 'relation',
      'reference_side', 'other_side', 'reference_signed_size', 'other_signed_size',
      'signed_size_difference', 'reference_notional', 'other_notional',
      'reference_weight_pct', 'other_weight_pct', 'reference_entry_price', 'other_entry_price',
    ].join(',')];
    for (const r of reports) {
      for (const p of r.positions) {
        lines.push([
          r.network, r.reference.address, r.other.address, r.reference.fetchedAt, r.other.fetchedAt,
          r.marketOverlapPct, r.directionalSimilarityPct, p.dex, p.coin, p.relation,
          p.referenceSide, p.otherSide, p.referenceSignedSize, p.otherSignedSize,
          p.signedSizeDifference, p.referenceNotional, p.otherNotional,
          p.referenceWeightPct, p.otherWeightPct, p.referenceEntryPx, p.otherEntryPx,
        ].map(csv).join(','));
      }
    }
    return lines.join('\n');
  }
  return reports.map((r) => {
    const side = (s: string | null): string => s ?? 'none';
    const rows: string[][] = [[
      'Market', 'Relation', 'Reference side', 'Other side', 'Reference size', 'Other size',
      'Size difference', 'Reference weight %', 'Other weight %',
    ]];
    for (const p of r.positions) {
      rows.push([
        p.coin, p.relation, side(p.referenceSide), side(p.otherSide),
        n(p.referenceSignedSize, 6), n(p.otherSignedSize, 6), n(p.signedSizeDifference, 6),
        n(p.referenceWeightPct), n(p.otherWeightPct),
      ]);
    }
    const widths = rows[0]!.map((_, i) => Math.max(...rows.map((row) => row[i]!.length)));
    const lines = [
      'Compare ' + r.other.address + ' with reference ' + r.reference.address + ' (' + r.network + ')',
      'Reference snapshot: ' + r.reference.fetchedAt + '; other snapshot: ' + r.other.fetchedAt,
      'Market overlap: ' + n(r.marketOverlapPct) + (r.marketOverlapPct === null ? '' : '%') +
        ' (' + r.sharedMarketCount + '/' + r.unionMarketCount + '); directional similarity: ' +
        n(r.directionalSimilarityPct) + (r.directionalSimilarityPct === null ? '' : '%'),
      'Same side: ' + r.sameSideCount + '; opposite side: ' + r.oppositeSideCount +
        '; reference only: ' + r.referenceOnlyCount + '; other only: ' + r.otherOnlyCount,
    ];
    if (r.positions.length === 0) lines.push('No matching positions.');
    else lines.push(...rows.map((row) => row.map((cell, i) => cell.padEnd(widths[i]!)).join('  ').trimEnd()));
    return lines.join('\n');
  }).join('\n\n');
}
