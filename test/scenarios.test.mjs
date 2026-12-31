import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { calculatePositionScenarios, formatPositionScenarios, filterWalletPositions, parseScenarios } from '../dist/index.js';

const address = '0x0000000000000000000000000000000000000001';
function position(coin, side, size, price, liquidationPx) {
  return {
    coin, side, size, entryPx: price, markPx: price, positionValue: size * price,
    unrealizedPnl: 10, returnOnEquityPct: 0, leverage: '2x cross',
    marginUsed: 100, liquidationPx,
  };
}
const snapshot = {
  address, fetchedAt: '2026-12-31T00:00:00.000Z', network: 'mainnet',
  accountValue: 10000, totalNotional: 1650, totalMarginUsed: 300, withdrawable: 9000,
  positions: [
    position('BTC', 'LONG', 2, 500, 460),
    position('ETH', 'SHORT', 1, 150, 170),
    position('xyz:TSLA', 'LONG', 5, 100, null),
  ],
};
const cli = (...args) => spawnSync(process.execPath, ['dist/cli.js', address, ...args], { encoding: 'utf8' });

test('price scenarios calculate long and short changes and separate perpetual DEXs', () => {
  const report = calculatePositionScenarios(snapshot, parseScenarios('-10,0,20,-10'));
  assert.deepEqual(report.scenarios.map((s) => s.changePct), [-10, 0, 20]);
  const down = report.scenarios[0];
  assert.deepEqual(down.positions.map((p) => p.pnlChange), [-100, 15, -50]);
  assert.equal(down.positions[0].reachesReportedLiquidationPrice, true);
  assert.equal(down.positions[2].reachesReportedLiquidationPrice, null);
  assert.deepEqual(down.dexes.map((d) => [d.dex, d.pnlChange]), [['default', -85], ['xyz', -50]]);
  const up = report.scenarios[2];
  assert.equal(up.positions[1].reachesReportedLiquidationPrice, true);
  assert.equal(up.positions[0].scenarioUnrealizedPnl, 210);
  const filtered = filterWalletPositions(snapshot, { coins: ['xyz:*'] });
  assert.equal(calculatePositionScenarios(filtered, [10]).scenarios[0].positions.length, 1);
});

test('price scenarios support JSON, CSV and table output and preserve missing prices', () => {
  const changed = {
    ...snapshot,
    positions: [...snapshot.positions, { ...position('SOL', 'LONG', 1, 100, null), positionValue: 0, markPx: null }],
  };
  const reports = [calculatePositionScenarios(changed, [-100])];
  assert.equal(reports[0].scenarios[0].dexes[0].pnlChange, null);
  assert.equal(reports[0].scenarios[0].positions[0].pnlChange, -1000);
  assert.equal(reports[0].scenarios[0].positions[3].scenarioPrice, null);
  assert.deepEqual(JSON.parse(formatPositionScenarios(reports, 'json')), reports[0]);
  assert.equal(formatPositionScenarios(reports, 'csv').split('\n').length, 5);
  assert.match(formatPositionScenarios(reports, 'table'), /positions without a current price|1 positions without/);
  const empty = calculatePositionScenarios({ ...snapshot, positions: [] }, [5]);
  assert.match(formatPositionScenarios([empty], 'table'), /No matching positions/);
});

test('scenario CLI rejects invalid percentages and incompatible modes', () => {
  for (const args of [
    ['--scenario'], ['--scenario='], ['--scenario=-101'], ['--scenario=10,'],
    ['--scenario=NaN'], ['--scenario=Infinity'], ['--scenario=0x10'],
    ['--scenario=5', '--history', '24h'], ['--scenario=5', '--risk'],
    ['--scenario=5', '--changes', '--watch', '5'],
    ['--scenario=5', '--scenario=10'],
    ['--scenario=' + Array.from({ length: 21 }, (_, i) => i).join(',')],
  ]) {
    const result = cli(...args);
    assert.equal(result.status, 2, args.join(' ') + ': ' + result.stderr);
  }
});
