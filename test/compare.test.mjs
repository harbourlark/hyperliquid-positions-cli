import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compareWalletPositions, formatWalletComparisons, loadSavedWalletSnapshots } from 'hyperliquid-positions-cli/compare';

const a = '0x0000000000000000000000000000000000000001';
const b = '0x0000000000000000000000000000000000000002';
const c = '0x0000000000000000000000000000000000000003';
function position(coin, side, size, price) {
  return { coin, side, size, entryPx: price, markPx: price, positionValue: size * price,
    unrealizedPnl: 0, returnOnEquityPct: 0, leverage: '2x cross', marginUsed: 10, liquidationPx: null };
}
function wallet(address, positions) {
  return { address, fetchedAt: '2026-12-31T00:00:00.000Z', network: 'mainnet',
    accountValue: 10000, totalNotional: positions.reduce((s, p) => s + p.positionValue, 0),
    totalMarginUsed: 100, withdrawable: 9000, positions };
}
const first = wallet(a, [
  position('BTC', 'LONG', 2, 100), position('ETH', 'SHORT', 1, 100),
  position('xyz:BTC', 'LONG', 1, 100),
]);
const second = wallet(b, [
  position('BTC', 'LONG', 4, 100), position('ETH', 'LONG', 2, 100),
  position('BTC-other', 'SHORT', 2, 100),
]);
const third = wallet(c, []);

test('compares shared, opposing and wallet-specific positions independently of wallet size', () => {
  const reports = compareWalletPositions([first, second, third]);
  assert.equal(reports.length, 2);
  const r = reports[0];
  const byCoin = Object.fromEntries(r.positions.map((p) => [p.coin, p]));
  assert.equal(byCoin.BTC.relation, 'same-side');
  assert.equal(byCoin.ETH.relation, 'opposite-side');
  assert.equal(byCoin.ETH.referenceSignedSize, -1);
  assert.equal(byCoin.ETH.signedSizeDifference, 3);
  assert.equal(byCoin['xyz:BTC'].relation, 'reference-only');
  assert.equal(byCoin['xyz:BTC'].dex, 'xyz');
  assert.equal(byCoin['BTC-other'].relation, 'other-only');
  assert.equal(r.sharedMarketCount, 2);
  assert.equal(r.unionMarketCount, 4);
  assert.equal(r.marketOverlapPct, 50);
  assert.equal(r.directionalSimilarityPct, 50);
  assert.equal(reports[1].referenceOnlyCount, 3);
  assert.equal(reports[1].directionalSimilarityPct, null);
  const empty = compareWalletPositions([{ ...first, positions: [] }, third])[0];
  assert.equal(empty.marketOverlapPct, null);
  assert.match(formatWalletComparisons([empty], 'table'), /No matching positions/);
});

test('rejects duplicate wallets, duplicate markets and mixed networks', () => {
  assert.throws(() => compareWalletPositions([first]), /at least two/);
  assert.throws(() => compareWalletPositions([first, first]), /Duplicate wallet/);
  assert.throws(() => compareWalletPositions([first, { ...second, network: 'testnet' }]), /different/);
  assert.throws(() => compareWalletPositions([first, { ...second, positions: [second.positions[0], second.positions[0]] }]), /Duplicate position/);
});

test('exports table, JSON and escaped CSV', () => {
  const quoted = wallet(b, [position('A,"B"', 'LONG', 1, 10)]);
  const reports = compareWalletPositions([first, quoted]);
  assert.equal(JSON.parse(formatWalletComparisons(reports, 'json')).sharedMarketCount, 0);
  assert.ok(formatWalletComparisons(reports, 'csv').includes('"A,""B"""'));
  assert.match(formatWalletComparisons(reports, 'table'), /reference-only/);
  assert.equal(JSON.parse(formatWalletComparisons(compareWalletPositions([first, second, third]), 'json')).length, 2);
});

test('CLI analyses saved JSON and risk exports offline and rejects invalid input', () => {
  const dir = mkdtempSync(join(tmpdir(), 'positions-compare-'));
  try {
    const save = (name, value) => {
      const path = join(dir, name);
      writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
      return path;
    };
    const one = save('one.json', first);
    const two = save('two.json', { snapshot: second, risk: {} });
    const both = save('both.json', [first, second]);
    const risk = save('risk.json', { snapshots: [first, second], portfolio: {} });
    const bad = save('bad.json', '{');
    const invalid = save('invalid.json', { ...first, positions: [{ ...first.positions[0], size: '2' }] });
    const cli = (...args) => spawnSync(process.execPath, ['dist/cli.js', ...args], {
      encoding: 'utf8', env: { ...process.env, HYPERLIQUID_ADDRESS: c }, timeout: 10000,
    });
    for (const args of [
      ['--from-file', one, '--from-file', two],
      ['--from-file', both],
      ['--from-file=' + risk],
    ]) {
      const result = cli('--compare', ...args, '--format', 'json');
      assert.equal(result.status, 0, result.stderr);
      assert.equal(JSON.parse(result.stdout).sharedMarketCount, 2);
    }
    const filtered = cli('--compare', '--from-file', both, '--coin', 'xyz:*', '--format', 'json');
    assert.equal(filtered.status, 0, filtered.stderr);
    assert.deepEqual(JSON.parse(filtered.stdout).positions.map((p) => p.coin), ['xyz:BTC']);
    const scenario = cli('--scenario=10', '--from-file', one, '--format', 'json');
    assert.equal(scenario.status, 0, scenario.stderr);
    assert.equal(JSON.parse(scenario.stdout).scenarios[0].changePct, 10);
    for (const args of [
      ['--compare', a],
      ['--compare', '--from-file', bad],
      ['--compare', '--from-file', invalid],
      ['--compare', '--from-file', join(dir, 'missing.json')],
      ['--compare', '--from-file', one],
      ['--compare', '--from-file', both, a],
      ['--compare', '--from-file', both, '--watch', '2'],
      ['--compare', '--from-file', both, '--testnet'],
      ['--from-file', both],
      ['--compare', '--from-file'],
      ['--compare', a, b, '--risk'],
      ['--compare', a, b, '--history', '1d'],
    ]) {
      const result = cli(...args);
      assert.equal(result.status, 2, args.join(' ') + ': ' + result.stderr);
    }
    assert.equal(loadSavedWalletSnapshots([both]).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
