import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import {
  fetchWalletOrderHistory,
  formatWalletOrderHistory,
} from '../dist/index.js';

const a = '0x000000000000000000000000000000000000000a';
const b = '0x000000000000000000000000000000000000000b';

function event(oid, status, overrides = {}, time = 1767225600000 + oid * 1000) {
  return {
    order: {
      coin: 'BTC', side: 'B', limitPx: '100', sz: '2', oid,
      timestamp: 1767225600000, triggerCondition: 'N/A', isTrigger: false,
      triggerPx: '0', isPositionTpsl: false, reduceOnly: false,
      orderType: 'Limit', origSz: '2', cloid: null, ...overrides,
    },
    status,
    statusTimestamp: time,
  };
}
function fill(oid, tid, px, sz, overrides = {}) {
  return {
    coin: 'BTC', oid, tid, px, sz, time: 1767225600000 + tid,
    crossed: false, closedPnl: '0', side: 'B', dir: 'Open Long',
    startPosition: '0', hash: '0x0', ...overrides,
  };
}
const firstFill = fill(1, 1, '98', '1');
const history = [
  event(1, 'filled', { sz: '0' }, 1767225610000),
  event(1, 'open'),
  event(2, 'marginCanceled', { sz: '1.5' }),
  event(3, 'badAloPxRejected'),
  event(4, 'filled', { coin: '@107', side: 'A', sz: '0' }),
  event(5, 'open', { coin: 'xyz:GOLD' }),
];
const fills = [
  firstFill, firstFill,
  fill(1, 2, '100', '1', { crossed: true, closedPnl: '-3' }),
  fill(2, 3, '100', '0.5'),
  fill(4, 4, '102', '2', { coin: '@107', side: 'A', closedPnl: '4' }),
];
function client(calls = []) {
  return {
    async getOrderHistory({ user }) { calls.push(['history', user]); return user === a ? history : [event(1, 'open')]; },
    async getUserFills({ user }) { calls.push(['fills', user]); return user === a ? fills : []; },
    async getSpotMetadata() {
      calls.push(['spot']);
      return {
        tokens: [{ index: 0, name: 'HYPE' }, { index: 1, name: 'USDC' }],
        universe: [{ index: 107, name: '@107', tokens: [0, 1], isCanonical: false }],
      };
    },
  };
}

test('order history keeps latest states and joins deduplicated fills across wallets', async () => {
  const calls = [];
  const reports = await fetchWalletOrderHistory([a, a.toUpperCase().replace('0X', '0x'), b], { client: client(calls) });
  assert.equal(reports.length, 2);
  const r = reports[0];
  assert.equal(r.orders.length, 5);
  const first = r.orders.find((o) => o.orderId === 1);
  assert.equal(first.status, 'filled');
  assert.equal(first.fillCount, 2);
  assert.equal(first.averageFillPrice, 99);
  assert.equal(first.priceDifferenceBps, -100);
  assert.equal(first.makerSize, 1);
  assert.equal(first.takerSize, 1);
  assert.equal(first.closedPnl, -3);
  assert.equal(first.lifetimeMs, 10000);
  const spot = r.orders.find((o) => o.orderId === 4);
  assert.equal(spot.market, 'HYPE/USDC');
  assert.equal(spot.priceDifferenceBps, -200);
  assert.deepEqual(
    [r.summary.open, r.summary.filled, r.summary.cancelled, r.summary.rejected, r.summary.partial],
    [1, 2, 1, 1, 1],
  );
  assert.equal(reports[1].orders[0].status, 'open');
  assert.equal(calls.filter((c) => c[0] === 'spot').length, 1);
  assert.match(formatWalletOrderHistory(reports, 'table'), /HYPE\/USDC/);
  const csv = formatWalletOrderHistory(reports, 'csv');
  assert.equal(csv.split('\n').length, 7);
  assert.match(csv, /,-3\n/);
  assert.equal(JSON.parse(formatWalletOrderHistory(reports, 'json')).length, 2);
});

test('order history filters markets, cancellation groups, sides, partial fills and time', async () => {
  const run = async (options) => (await fetchWalletOrderHistory(a, { client: client(), ...options }))[0].orders.map((o) => o.orderId);
  assert.deepEqual(await run({ coins: ['hype/usdc'] }), [4]);
  assert.deepEqual(await run({ statuses: ['cancelled'] }), [2]);
  assert.deepEqual(await run({ statuses: ['badAloPxRejected'] }), [3]);
  assert.deepEqual(await run({ partialOnly: true }), [2]);
  assert.deepEqual(await run({ side: 'sell' }), [4]);
  assert.equal((await run({ includeHip3: false })).includes(5), false);
  assert.deepEqual(await run({ since: 1767225603000, until: 1767225605000 }), [5, 4, 3]);
});

test('order history reports incomplete execution data and rejects invalid requests', async () => {
  const c = client();
  c.getUserFills = async () => [];
  const [r] = await fetchWalletOrderHistory(a, { client: c });
  assert.match(r.warnings.join(' '), /3 order/);
  const empty = await fetchWalletOrderHistory(a, { client: c, coins: ['SOL'] });
  assert.equal(formatWalletOrderHistory(empty, 'csv').split('\n').length, 1);
  await assert.rejects(fetchWalletOrderHistory('invalid', { client: c }), /Invalid Hyperliquid wallet/);
  await assert.rejects(fetchWalletOrderHistory(a, { client: c, since: 2, until: 1 }), /since must not/);
  c.getOrderHistory = () => new Promise(() => {});
  await assert.rejects(fetchWalletOrderHistory(a, { client: c, timeoutMs: 100 }), /timed out/);
});

test('order-history CLI provides help and usage errors', () => {
  const run = (...args) => spawnSync(process.execPath, ['dist/cli.js', 'order-history', ...args], {
    cwd: new URL('..', import.meta.url), encoding: 'utf8',
    env: { ...process.env, HYPERLIQUID_ADDRESS: '' },
  });
  const help = run('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--partial/);
  for (const args of [[], [a, '--unknown'], [a, '--side', 'long'], [a, '--format', 'xml'], [a, '--timeout', '1']]) {
    assert.equal(run(...args).status, 2, args.join(' '));
  }
});
