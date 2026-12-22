import assert from 'node:assert/strict';
import {
  aggregatePortfolioRisk,
  clearClientCache,
  dedupeAddresses,
  fetchWalletSnapshot,
  fetchWalletSnapshots,
  formatPortfolioRiskTable,
  formatRiskSummaryCsv,
  formatRiskSummaryTable,
  formatSnapshotsCsv,
  formatSnapshotTable,
  getCachedNetworks,
  getHyperliquidRestClient,
  isValidEvmAddress,
  normalizeAddress,
  rankPositions,
  summariseWalletRisk,
  validateFillsLimit,
  validateTimeoutMs,
} from './index.js';

// Public Hyperliquid HLP vault address (read-only public info endpoint, zero API keys)
const HLP_VAULT = '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303';

async function main(): Promise<void> {
  let passed = 0;
  const check = (name: string, fn: () => void): void => {
    fn();
    passed++;
    console.log(`PASS [${passed}] ${name}`);
  };

  // 1. Validation & deduplication
  check('isValidEvmAddress accepts valid 0x address', () => {
    assert.equal(isValidEvmAddress(HLP_VAULT), true);
    assert.equal(isValidEvmAddress('0x123'), false);
    assert.equal(isValidEvmAddress('not-an-address'), false);
  });

  check('normalizeAddress trims and rejects invalid input', () => {
    assert.equal(normalizeAddress(`  ${HLP_VAULT}  `), HLP_VAULT);
    assert.throws(() => normalizeAddress('0xZZZ'), /Invalid Hyperliquid wallet address/);
  });

  check('dedupeAddresses removes case-insensitive duplicates', () => {
    const deduped = dedupeAddresses([HLP_VAULT, `0x${HLP_VAULT.slice(2).toUpperCase()}`]);
    assert.deepEqual(deduped, [HLP_VAULT]);
  });

  check('validateFillsLimit enforces 1..500 range', () => {
    assert.equal(validateFillsLimit(undefined), undefined);
    assert.equal(validateFillsLimit(10), 10);
    assert.throws(() => validateFillsLimit(0), /fillsLimit/);
    assert.throws(() => validateFillsLimit(501), /fillsLimit/);
  });

  check('validateTimeoutMs enforces 100..120000 range', () => {
    assert.equal(validateTimeoutMs(undefined), 15_000);
    assert.equal(validateTimeoutMs(5000), 5000);
    assert.throws(() => validateTimeoutMs(-1), /timeoutMs/);
    assert.throws(() => validateTimeoutMs(500_000), /timeoutMs/);
  });

  // 2. Lazy client cache
  check('getHyperliquidRestClient caches per network and clears cleanly', () => {
    clearClientCache();
    const a = getHyperliquidRestClient(false);
    const b = getHyperliquidRestClient(false);
    assert.equal(a, b);
    assert.deepEqual(getCachedNetworks(), ['mainnet']);
    const t = getHyperliquidRestClient(true);
    assert.notEqual(a, t);
    assert.deepEqual(getCachedNetworks().sort(), ['mainnet', 'testnet']);
    clearClientCache();
    assert.deepEqual(getCachedNetworks(), []);
  });

  // 3. Live mainnet snapshot with --all options (zero API keys)
  const snapshot = await fetchWalletSnapshot(HLP_VAULT, {
    includeOrders: true,
    includeSpot: true,
    includeVaults: true,
    fillsLimit: 5,
    timeoutMs: 20_000,
  });

  check('live mainnet fetchWalletSnapshot returns account summary and positions', () => {
    assert.equal(snapshot.address, HLP_VAULT);
    assert.equal(snapshot.network, 'mainnet');
    assert.equal(Number.isFinite(snapshot.accountValue), true);
    assert.equal(Array.isArray(snapshot.positions), true);
    assert.equal(Array.isArray(snapshot.openOrders), true);
    assert.equal(Array.isArray(snapshot.spotBalances), true);
    assert.equal(Array.isArray(snapshot.recentFills), true);
    assert.equal(Array.isArray(snapshot.vaultDeposits), true);
  });

  // 4. Batch fetch with deduplication
  const batch = await fetchWalletSnapshots([HLP_VAULT, `0x${HLP_VAULT.slice(2).toUpperCase()}`], {
    timeoutMs: 20_000,
  });

  check('live mainnet fetchWalletSnapshots deduplicates and shares allMids', () => {
    assert.equal(batch.length, 1);
    assert.equal(batch[0]?.address, HLP_VAULT);
  });

  // 5. Risk analytics on live mainnet snapshot
  const risk = summariseWalletRisk(snapshot);
  const portfolio = aggregatePortfolioRisk(batch);
  const ranked = rankPositions(snapshot.positions, { sortBy: 'notional', limit: 5 });

  check('live mainnet risk analytics compute utilisation, exposure, and ranked positions', () => {
    assert.equal(risk.address, HLP_VAULT);
    assert.equal(Number.isFinite(risk.marginUtilisationPct), true);
    assert.equal(Number.isFinite(risk.effectiveLeverage), true);
    assert.equal(portfolio.walletCount, 1);
    assert.equal(ranked.length <= 5, true);
  });

  // 6. Formatters
  check('formatSnapshotTable and formatRiskSummaryTable render non-empty summaries', () => {
    const table = formatSnapshotTable(snapshot);
    const riskTable = formatRiskSummaryTable(risk);
    const portTable = formatPortfolioRiskTable(portfolio);
    assert.equal(table.includes(HLP_VAULT), true);
    assert.equal(table.includes('Account Value'), true);
    assert.equal(riskTable.includes('Risk & Exposure Summary'), true);
    assert.equal(portTable.includes('Portfolio Risk Summary'), true);
  });

  check('formatSnapshotsCsv and formatRiskSummaryCsv render CSV headers', () => {
    const csv = formatSnapshotsCsv(batch);
    const riskCsv = formatRiskSummaryCsv([risk]);
    assert.equal(csv.startsWith('address,'), true);
    assert.equal(riskCsv.startsWith('address,network,account_value,'), true);
  });

  // 7. Error path
  await assert.rejects(() => fetchWalletSnapshot('0xinvalid'), /Invalid Hyperliquid wallet address/);
  passed++;
  console.log(`PASS [${passed}] fetchWalletSnapshot rejects invalid address`);

  console.log(
    `\nAll ${passed} live smoke checks passed (accountValue=$${snapshot.accountValue.toFixed(2)}, positions=${snapshot.positions.length}, marginUtil=${risk.marginUtilisationPct.toFixed(2)}%).`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
