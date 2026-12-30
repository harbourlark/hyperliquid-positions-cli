import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { filterWalletPositions } from '../dist/index.js';

const address = '0x0000000000000000000000000000000000000001';
function position(coin, side, positionValue, liquidationPx) {
  return {
    coin, side, size: 1, entryPx: 100, markPx: 100, positionValue,
    unrealizedPnl: 0, returnOnEquityPct: 0, leverage: '2x cross',
    marginUsed: positionValue / 2, liquidationPx,
  };
}
const snapshot = {
  address, fetchedAt: '2026-12-30T00:00:00.000Z', network: 'mainnet',
  accountValue: 10000, totalNotional: 1650, totalMarginUsed: 825, withdrawable: 9000,
  positions: [
    position('BTC', 'LONG', 1000, null),
    position('xyz:TSLA', 'LONG', 500, 90),
    position('ETH', 'SHORT', 150, 105),
  ],
};
const cli = (...args) => spawnSync(process.execPath, ['dist/cli.js', address, ...args], { encoding: 'utf8' });

test('filters and sorts current positions without changing account totals', () => {
  const result = filterWalletPositions(snapshot, {
    coins: ['btc', 'xyz:*'], side: 'LONG', minNotional: 200, sortBy: 'liquidation-distance',
  });
  assert.deepEqual(result.positions.map((p) => p.coin), ['xyz:TSLA', 'BTC']);
  assert.equal(result.totalNotional, 1650);
  assert.equal(snapshot.positions[0].coin, 'BTC');
  assert.deepEqual(
    filterWalletPositions(snapshot, { sortBy: 'liquidation-distance', limit: 1 }).positions.map((p) => p.coin),
    ['ETH'],
  );
});

test('rejects invalid or incompatible position filters', () => {
  for (const args of [
    ['--side', 'both'], ['--sort', 'unknown'], ['--min-value', '-1'],
    ['--limit', '0'], ['--limit', '1.5'], ['--history', '7d', '--sort', 'pnl'],
    ['--changes', '--watch', '5', '--coin', 'BTC'], ['--events'],
  ]) {
    const result = cli(...args);
    assert.equal(result.status, 2, args.join(' ') + ': ' + result.stderr);
  }
});
