import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  fetchAccountHistory,
  parseHistoryDuration,
  parseHistoryTime,
} from '../dist/history.js';
import { formatAccountHistoryCsv, formatAccountHistoryTable } from '../dist/history-format.js';
import { clearClientCache, getHyperliquidRestClient } from '../dist/index.js';
import { parseArgs } from '../dist/cli.js';

const WALLET = '0x1111111111111111111111111111111111111111';
const START = Date.parse('2026-12-01T00:00:00Z');
const END = Date.parse('2026-12-03T00:00:00Z');
const DAY = 86_400_000;

let sequence = 0;
function fill(overrides = {}) {
  sequence++;
  return {
    coin: 'BTC',
    px: '100',
    sz: '1',
    side: 'B',
    time: START,
    startPosition: '0',
    dir: overrides.side === 'A' ? 'Close Long' : 'Open Long',
    closedPnl: '0',
    hash: '0x0',
    oid: sequence,
    crossed: false,
    tid: sequence,
    fee: '0',
    feeToken: 'USDC',
    ...overrides,
  };
}

function funding(overrides = {}, delta = {}) {
  return {
    time: START + DAY,
    hash: '0x0',
    ...overrides,
    delta: {
      type: 'funding',
      coin: 'BTC',
      usdc: '-2',
      szi: '1',
      fundingRate: '0.0001',
      nSamples: null,
      ...delta,
    },
  };
}

function fakeClient({ fills = [], funding: payments = [], fillPage = 2000, fundingPage = 500, metadataFails = false } = {}) {
  const calls = [];
  return {
    calls,
    async getUserFillsByTime(request) {
      calls.push({ type: 'fills', ...request });
      return fills.filter((f) => f.time >= request.startTime && f.time <= request.endTime).slice(0, fillPage);
    },
    async getUserFundingHistory(request) {
      calls.push({ type: 'funding', ...request });
      return payments.filter((f) => f.time >= request.startTime && f.time <= request.endTime).slice(0, fundingPage);
    },
    async getSpotMetadata() {
      calls.push({ type: 'metadata' });
      if (metadataFails) throw new Error('metadata unavailable');
      return {
        tokens: [
          { index: 0, name: 'USDC' },
          { index: 1, name: 'USOL' },
        ],
        universe: [{ index: 156, name: '@156', tokens: [1, 0], isCanonical: false }],
      };
    },
  };
}

const range = { startTime: START, endTime: END };

describe('account history', () => {
  it('paginates overlapping timestamps without losing distinct fills or double counting', async () => {
    const fills = [
      fill({ time: START, px: '100', sz: '2' }),
      fill({ time: START + 1, px: '130', sz: '1', crossed: true }),
      fill({ time: START + 1, px: '140', sz: '1', side: 'A', closedPnl: '30' }),
      fill({ time: START + 1, px: '120', sz: '1', side: 'A', closedPnl: '10' }),
      fill({ time: START, coin: 'unused' }),
      fill({ time: END, px: '150', sz: '1', side: 'A', closedPnl: '40' }),
    ];
    fills[4].time = START + DAY;
    fills.sort((a, b) => a.time - b.time);
    const payments = [
      funding({ time: START + DAY }, { coin: 'BTC', usdc: '-2' }),
      funding({ time: START + DAY }, { coin: 'ETH', usdc: '3' }),
      funding({ time: START + DAY + 1 }, { coin: 'BTC', usdc: '0.5' }),
      funding({ time: END }, { coin: 'ETH', usdc: '-1' }),
    ];
    const client = fakeClient({ fills, funding: payments, fillPage: 4, fundingPage: 3 });
    const h = await fetchAccountHistory(WALLET, { ...range, client, coins: ['btc'] });

    assert.equal(h.complete, true);
    assert.equal(h.events.length, 7);
    assert.deepEqual(h.events.map((e) => e.time), [...h.events.map((e) => e.time)].sort((a, b) => a - b));
    const btc = h.markets[0];
    assert.equal(h.markets.length, 1);
    assert.equal(btc.fillCount, 5);
    assert.equal(btc.buySize, 3);
    assert.equal(btc.sellSize, 3);
    assert.equal(btc.averageBuyPx, 110);
    assert.equal(btc.averageSellPx, 410 / 3);
    assert.equal(btc.volume, 740);
    assert.equal(btc.makerFills, 4);
    assert.equal(btc.takerFills, 1);
    assert.equal(btc.closedPnl, 80);
    assert.equal(btc.fundingReceived, 0.5);
    assert.equal(btc.fundingPaid, 2);
    assert.equal(btc.netFunding, -1.5);
    assert.equal(btc.combinedPnl, 78.5);
    assert.deepEqual(h.defaultPerpDaily.map((d) => d.date), ['2026-12-01', '2026-12-02', '2026-12-03']);
    assert.equal(h.defaultPerpDaily[1].closedPnl, 0);
    assert.equal(h.defaultPerpDaily[1].netFunding, -1.5);
    for (const call of client.calls) {
      assert.equal(call.user, WALLET);
      assert.equal(call.endTime, END);
    }
    assert.equal(client.calls[0].aggregateByTime, false);

    const all = await fetchAccountHistory(WALLET, { ...range, client });
    assert.equal(all.events.length, fills.length + payments.length);
  });

  it('keeps spot, HIP-3 and funding-only markets separate and filters by pair name', async () => {
    const client = fakeClient({
      fills: [
        fill({ closedPnl: '5' }),
        fill({ coin: '@156', px: '20', sz: '2' }),
        fill({ coin: 'xyz:GOLD', px: '2000', closedPnl: '10' }),
        fill({ coin: 'PURR/USDC', px: '1' }),
      ],
      funding: [
        funding({}, { coin: 'xyz:GOLD', usdc: '-3' }),
        funding({}, { coin: 'SOL', usdc: '4' }),
      ],
    });
    const h = await fetchAccountHistory(WALLET, { ...range, client });
    assert.deepEqual(
      Object.fromEntries(h.markets.map((m) => [m.coin, [m.name, m.market]])),
      {
        BTC: ['BTC', 'perp'],
        '@156': ['USOL/USDC', 'spot'],
        'xyz:GOLD': ['xyz:GOLD', 'hip3'],
        'PURR/USDC': ['PURR/USDC', 'spot'],
        SOL: ['SOL', 'perp'],
      },
    );
    assert.equal(h.defaultPerpTotals.closedPnl, 5);
    assert.equal(h.defaultPerpTotals.netFunding, 4);

    const noHip3 = await fetchAccountHistory(WALLET, { ...range, client, includeHip3: false });
    assert.equal(noHip3.events.some((e) => e.coin.startsWith('xyz:')), false);

    const spot = await fetchAccountHistory(WALLET, { ...range, client, coins: ['usol/usdc'] });
    assert.deepEqual(spot.events.map((e) => e.coin), ['@156']);

    const unavailable = fakeClient({ fills: [fill({ coin: '@156' })], metadataFails: true });
    const fallback = await fetchAccountHistory(WALLET, { ...range, client: unavailable });
    assert.equal(fallback.markets[0].name, '@156');
    assert.match(fallback.warnings[0], /Spot pair names/);
    await assert.rejects(
      fetchAccountHistory(WALLET, { ...range, client: unavailable, coins: ['USOL/USDC'] }),
      /metadata unavailable/,
    );
  });

  it('marks truncated and non-advancing history as incomplete', async () => {
    const fills = [fill({ time: START }), fill({ time: START + 1 }), fill({ time: START + 2 })];
    const client = fakeClient({ fills, fillPage: 2 });
    const partial = await fetchAccountHistory(WALLET, { ...range, client, maxPages: 1 });
    assert.equal(partial.complete, false);
    assert.equal(partial.pagination.fills.stopReason, 'max-pages');
    assert.equal(partial.pagination.fills.lastRetrievedTime, START + 1);
    assert.equal(partial.pagination.funding.complete, true);
    assert.match(formatAccountHistoryTable(partial), /Warning: Fills history is incomplete/);
    assert.match(formatAccountHistoryCsv([partial]), /,false$/);

    const filtered = await fetchAccountHistory(WALLET, { ...range, client, maxPages: 1, coins: ['ETH'] });
    assert.equal(filtered.markets.length, 0);
    assert.match(formatAccountHistoryCsv([filtered]), /,false$/);

    const crowded = Array.from({ length: 2001 }, () => fill({ time: START }));
    const stuck = await fetchAccountHistory(WALLET, { ...range, client: fakeClient({ fills: crowded }) });
    assert.equal(stuck.complete, false);
    assert.equal(stuck.pagination.fills.stopReason, 'timestamp-limit');
    assert.equal(stuck.events.length, 2000);
  });

  it('propagates request errors, timeouts and invalid responses', async () => {
    const failing = fakeClient();
    failing.getUserFundingHistory = async () => { throw new Error('rate limited'); };
    await assert.rejects(fetchAccountHistory(WALLET, { ...range, client: failing }), /rate limited/);

    const slow = fakeClient();
    slow.getUserFillsByTime = () => new Promise(() => {});
    await assert.rejects(fetchAccountHistory(WALLET, { ...range, client: slow, timeoutMs: 100 }), /timed out/);

    const outside = fakeClient();
    outside.getUserFillsByTime = async () => [fill({ time: START - 1 })];
    await assert.rejects(fetchAccountHistory(WALLET, { ...range, client: outside }), /outside the requested/);

    const invalid = fakeClient({ fills: [fill({ px: 'invalid' })] });
    await assert.rejects(fetchAccountHistory(WALLET, { ...range, client: invalid }), /invalid price/);

    const unused = fakeClient();
    await assert.rejects(fetchAccountHistory('bad', { ...range, client: unused }), /Invalid Hyperliquid wallet/);
    await assert.rejects(fetchAccountHistory(WALLET, { startTime: END, endTime: START, client: unused }), /start time/);
    await assert.rejects(fetchAccountHistory(WALLET, { ...range, maxPages: 0, client: unused }), /maxPages/);
    assert.equal(unused.calls.length, 0);
  });

  it('uses the SDK testnet client and defaults to the previous seven days', async (t) => {
    clearClientCache();
    const client = getHyperliquidRestClient(true);
    const calls = [];
    t.mock.method(client, 'getUserFillsByTime', async (request) => { calls.push(request); return []; });
    t.mock.method(client, 'getUserFundingHistory', async (request) => { calls.push(request); return []; });
    t.after(() => clearClientCache());
    const h = await fetchAccountHistory(WALLET, { testnet: true, endTime: END });
    assert.equal(h.network, 'testnet');
    assert.equal(h.startTime, END - 7 * DAY);
    assert.equal(calls.length, 2);
    assert.equal(h.complete, true);
    assert.match(formatAccountHistoryTable(h), /No fills or funding payments found/);
    assert.equal(formatAccountHistoryCsv([h]).split('\n').length, 1);
  });

  it('exports summaries and individual events to CSV, JSON and tables', async () => {
    const client = fakeClient({
      fills: [
        fill({ coin: '@156', dir: 'Buy, "quoted"', px: '20', sz: '2' }),
        fill({ coin: '=FORMULA', time: START + 1 }),
      ],
      funding: [funding({ time: END }, { usdc: '-1.25' })],
    });
    const h = await fetchAccountHistory(WALLET, { ...range, client });
    const summary = formatAccountHistoryCsv([h]).split('\n');
    assert.equal(summary.length, 4);
    for (const line of summary) {
      assert.equal(line.split(',').length, summary[0].split(',').length);
    }
    const events = formatAccountHistoryCsv([h], { events: true }).split('\n');
    assert.equal(events.length, 4);
    assert.match(events[1], /"Buy, ""quoted"""/);
    assert.match(events[2], /'=FORMULA/);
    assert.match(events[3], /,-1.25,/);
    assert.match(formatAccountHistoryTable(h), /USOL\/USDC/);
    assert.match(formatAccountHistoryTable(h, { events: true }), /Funding/);
    assert.deepEqual(JSON.parse(JSON.stringify(h)), h);
  });

  it('parses history periods, dates and CLI options', () => {
    assert.equal(parseHistoryDuration('12h'), 12 * 3_600_000);
    assert.equal(parseHistoryDuration('1.5d'), 1.5 * DAY);
    assert.equal(parseHistoryDuration('2w'), 14 * DAY);
    assert.equal(parseHistoryTime('2026-12-01'), START);
    assert.equal(parseHistoryTime('2026-12-01T01:00:00+01:00'), START);
    assert.equal(parseHistoryTime(String(START)), START);
    assert.equal(parseHistoryTime('2024-02-29'), Date.parse('2024-02-29T00:00:00Z'));

    const relative = parseArgs([WALLET, '--history=2d', '--until', '2026-12-03', '--coin', 'BTC,ETH', '--coin', '@156', '--no-hip3', '--testnet', '--max-pages', '3', '--events', '-f', 'csv']);
    assert.deepEqual(relative.history, {
      endTime: END,
      startTime: START,
      maxPages: 3,
      testnet: true,
      includeHip3: false,
      coins: ['BTC', 'ETH', '@156'],
    });
    assert.equal(relative.events, true);
    assert.equal(parseArgs([WALLET, '--since', '2026-12-01', '--until', '2026-12-03']).history.startTime, START);
    assert.equal(parseArgs([WALLET]).history, undefined);
  });

  it('rejects invalid or conflicting history CLI arguments with usage errors', () => {
    const invalid = [
      ['--history'],
      ['--history', '0d'],
      ['--history', 'week'],
      ['--since', '2026-02-30'],
      ['--since', '2026-12-01T10:00:00'],
      ['--since', '2026-12-03', '--until', '2026-12-01'],
      ['--history', '7d', '--since', '2026-12-01'],
      ['--history', '7d', '--max-pages', '101'],
      ['--history', '7d', '--coin', 'BTC,'],
      ['--history', '7d', '--risk'],
      ['--history', '7d', '--watch', '5'],
      ['--coin', 'BTC'],
      ['--events'],
    ];
    for (const args of invalid) assert.throws(() => parseArgs([WALLET, ...args]), { name: 'UsageError' });
    const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
    const result = spawnSync(process.execPath, [cli, WALLET, '--history', 'bad'], { encoding: 'utf8' });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /History period/);
  });
});
