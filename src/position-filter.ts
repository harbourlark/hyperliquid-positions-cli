import { rankPositions, type PositionSortBy, type RankPositionsOptions } from './analytics.js';
import type { WalletSnapshot } from './client.js';

export interface PositionFilterOptions extends RankPositionsOptions {
  /** Exact market names, matched without regard to case, or a DEX wildcard such as xyz followed by :*. */
  coins?: string[];
}

const sorts: readonly PositionSortBy[] = ['notional', 'pnl', 'roe', 'margin', 'liquidation-distance'];

function isSort(value: string): value is PositionSortBy {
  return sorts.some((sort) => sort === value);
}

export function parsePositionFilters(
  input: Partial<Record<'--sort' | '--side' | '--min-value' | '--limit', string>>,
  coins: string[],
): PositionFilterOptions | undefined {
  if (Object.keys(input).length === 0 && coins.length === 0) return undefined;
  const result: PositionFilterOptions = {};
  if (coins.length) result.coins = [...new Set(coins.map((c) => c.toLowerCase()))];
  const sort = input['--sort'];
  if (sort !== undefined) {
    if (!isSort(sort)) throw new Error('--sort must be ' + sorts.join(', ') + '.');
    result.sortBy = sort;
  }
  const side = input['--side'];
  if (side !== undefined) {
    const value = side.toLowerCase();
    if (value !== 'long' && value !== 'short') throw new Error('--side must be long or short.');
    result.side = value === 'long' ? 'LONG' : 'SHORT';
  }
  const min = input['--min-value'];
  if (min !== undefined) {
    const value = Number(min);
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(min) || !Number.isFinite(value)) {
      throw new Error('--min-value must be a non-negative number.');
    }
    result.minNotional = value;
  }
  const limit = input['--limit'];
  if (limit !== undefined) {
    const value = Number(limit);
    if (!/^\d+$/.test(limit) || !Number.isSafeInteger(value) || value < 1) {
      throw new Error('--limit must be a positive integer.');
    }
    result.limit = value;
  }
  return result;
}

/** Filter and sort displayed positions while preserving whole-account totals. */
export function filterWalletPositions(
  snapshot: WalletSnapshot,
  options: PositionFilterOptions,
): WalletSnapshot {
  const coins = options.coins?.map((coin) => coin.toLowerCase());
  const positions = snapshot.positions.filter((position) => {
    if (!coins?.length) return true;
    const coin = position.coin.toLowerCase();
    return coins.some((filter) =>
      filter.endsWith(':*')
        ? coin.startsWith(filter.slice(0, -1))
        : coin === filter,
    );
  });
  return {
    ...snapshot,
    positions: rankPositions(positions, options).map((ranked) => ranked.position),
  };
}
