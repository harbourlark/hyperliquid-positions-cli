import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import {
  fetchLiquidationHistory,
  formatLiquidationHistoryCsv,
  formatLiquidationHistoryTable,
} from '../dist/index.js';

const user = '0x00000000000000000000000000000000000000ab';
const other = '0x00000000000000000000000000000000000000cd';

function fixture() {
  const ledger = [
    {
      time: 1000,
      hash: '0xledger',
      delta: {
        type: 'liquidation',
        leverageType: 'Cross',
        accountValue: '12',
        liquidatedNtlPos: '1500',
        liquidatedPositions: [
          { coin: 'BTC', szi: '0.01' },
          { coin: 'xyz:GOLD', szi: '-2' },
        ],
      },
    },
    { time: 1100, hash: '0xdeposit', delta: { type: 'deposit', usdc: '50' } },
  ];
  const base = {
    coin: 'BTC', px: '50000', sz: '0.01', side: 'A', time: 1000,
    startPosition: '0.01', dir: 'Close Long', closedPnl: '-20',
    hash: '0xfill', oid: 1, tid: 1, crossed: true, 
    liquidation: { liquidatedUser: user.toUpperCase().replace('0X', '0x'), markPx: '50100', method: 'market' },
  };
  const fills = [
    base,
    { ...base, tid: 2, time: 1010, liquidation: { liquidatedUser: other, markPx: '50100', method: 'market' } },
    {
      ...base, tid: 3, time: 1020, coin: 'xyz:GOLD', px: '500', sz: '2', side: 'B',
      closedPnl: '-10',
      liquidation: { liquidatedUser: user, markPx: '499', method: 'backstop' },
    },
    {
      ...base, tid: 4, time: 1030,
      liquidation: undefined,
    },
  ];
  const calls = [];
  const client = {
    async getUserNonFundingLedgerUpdates(request) {
      calls.push(request);
      return ledger.filter((e) => e.time >= request.startTime && e.time <= request.endTime);
    },
    async getUserFillsByTime(request) {
      calls.push(request);
      return fills.filter((e) => e.time >= request.startTime && e.time <= request.endTime);
    },
  };
  return { client, calls };
}

test('liquidation history separates liquidated fills, counterparties and ledger entries', async () => {
  const { client, calls } = fixture();
  const range = { client, startTime: 0, endTime: 2000, testnet: true };
  const h = await fetchLiquidationHistory(user, range);
  assert.equal(h.network, 'testnet');
  assert.equal(h.complete, true);
  assert.equal(h.ledger.length, 1);
  assert.deepEqual(h.ledger[0].positions.map((p) => p.side), ['long', 'short']);
  assert.deepEqual(h.fills.map((f) => [f.coin, f.role, f.positionSide]), [
    ['BTC', 'liquidated', 'long'],
    ['xyz:GOLD', 'liquidated', 'short'],
  ]);
  assert.ok(calls.every((c) => c.user === user));

  const all = await fetchLiquidationHistory(user, { ...range, includeCounterparty: true });
  assert.equal(all.fills.length, 3);
  assert.equal(all.fills.find((f) => f.tradeId === 2).role, 'counterparty');
  assert.equal(all.markets.find((m) => m.coin === 'BTC').fills, 1);

  const main = await fetchLiquidationHistory(user, { ...range, includeHip3: false });
  assert.deepEqual(main.ledger[0].positions.map((p) => p.coin), ['BTC']);
  assert.equal(main.ledger[0].liquidatedNotional, 1500);
  assert.equal(main.fills.length, 1);

  const filtered = await fetchLiquidationHistory(user, { ...range, coins: ['ETH'] });
  assert.equal(filtered.ledger.length, 0);
  assert.equal(filtered.fills.length, 0);
  assert.match(formatLiquidationHistoryTable(filtered), /No liquidations found/);

  const csv = formatLiquidationHistoryCsv([all]).split('\n');
  assert.equal(csv.length, 5);
  const count = csv[0].split(',').length;
  for (const line of csv) assert.equal(line.split(',').length, count);
  assert.match(formatLiquidationHistoryTable(h), /backstop/);

  const partial = await fetchLiquidationHistory(user, {
    ...range, maxPages: 1, coins: ['ETH'],
  });
  assert.equal(partial.complete, false);
  assert.equal(partial.warnings.length, 2);
  const incomplete = formatLiquidationHistoryCsv([partial]).split('\n');
  assert.equal(incomplete[1].split(',').length, count);
});

test('CLI rejects conflicting liquidation options before making requests', () => {
  for (const flags of [
    ['--include-counterparty'],
    ['--liquidations', '--risk', '--orders'],
    ['--liquidations', '--changes', '--watch', '5'],
    ['--liquidations', '--events'],
  ]) {
    const result = spawnSync(process.execPath, ['dist/cli.js', user, ...flags], { encoding: 'utf8' });
    assert.equal(result.status, 2, flags.join(' ') + ': ' + result.stderr);
  }
});
