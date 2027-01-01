#!/usr/bin/env node
import { OrderHistoryUsageError, runOrderHistoryCli } from './order-history.js';
import { calculatePositionScenarios, formatPositionScenarios, parseScenarios } from './scenarios.js';
import { compareWalletPositions, formatWalletComparisons, loadSavedWalletSnapshots } from './compare.js';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { aggregatePortfolioRisk, summariseWalletRisk } from './analytics.js';
import { fetchWalletSnapshots, type WalletSnapshotOptions } from './client.js';
import {
  formatPortfolioRiskTable,
  formatRiskSummaryCsv,
  formatRiskSummaryTable,
  formatSnapshotsCsv,
  formatSnapshotTable,
} from './format.js';
import {
  DEFAULT_HISTORY_MAX_PAGES,
  fetchAccountHistory,
  parseHistoryDuration,
  parseHistoryTime,
  validateHistoryOptions,
  type AccountHistory,
  type AccountHistoryOptions,
} from './history.js';
import { formatAccountHistoryCsv, formatAccountHistoryTable } from './history-format.js';
import { dedupeAddresses, validateFillsLimit, validateTimeoutMs } from './validation.js';
import {
  fetchLiquidationHistory,
  formatLiquidationHistoryCsv,
  formatLiquidationHistoryTable,
  type LiquidationHistory,
  type LiquidationHistoryOptions,
} from './liquidations.js';
import { resolve } from 'node:path';
import {
  filterWalletPositions,
  parsePositionFilters,
  type PositionFilterOptions,
} from './position-filter.js';
import {
  createWalletChangeTracker,
  formatWalletChanges,
  validateWalletChangeOptions,
  type TrackWalletChangesOptions,
} from './changes.js';

type OutputFormat = 'table' | 'json' | 'csv';

class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

interface CliArgs {
  addresses: string[];
  format: OutputFormat;
  watchSec: number | null;
  risk: boolean;
  options: WalletSnapshotOptions;
  help: boolean;
  version: boolean;
  history?: AccountHistoryOptions;
  historyDurationMs?: number;
  events?: boolean;
  changes?: TrackWalletChangesOptions;
  liquidations?: boolean;
  includeCounterparty?: boolean;
  positionFilters?: PositionFilterOptions;
  scenarios?: number[];
  compare?: boolean;
  savedFiles?: string[];
}

function getVersion(): string {
  try {
    const pkgUrl = new URL('../package.json', import.meta.url);
    const pkg = JSON.parse(readFileSync(pkgUrl, 'utf8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function printHelp(): void {
  console.log(`hyperliquid-positions v${getVersion()} - Read-only Hyperliquid wallet & position inspector

Usage:
  hyperliquid-positions <0xAddress> [0xAddress2 ...] [options]
  hyperliquid-positions order-history <0xAddress> [0xAddress2 ...] [options]

Options:
  --address, -a <addr>   Wallet address (repeatable or comma-separated)
  --format, -f <fmt>     Output format: table | json | csv (default: table)
  --risk                 Include margin utilisation, net exposure, and liquidation buffer analytics
  --orders               Include open orders
  --spot                 Include non-zero spot balances
  --vaults               Include active vault deposits
  --fills <n>            Include N most recent fills (1-500)
  --all                  Include orders, spot balances, vaults, and 10 recent fills
  --no-hip3              Skip builder-deployed HIP-3 perp DEXs (default DEX only)
  --testnet              Query Hyperliquid testnet instead of mainnet
  --timeout <ms>         Per-request timeout in milliseconds (default: 15000)
  --watch, -w <sec>      Poll and refresh every N seconds
  --history <period>     Show fills and funding history for a period (for example 24h, 7d, 2w)
  --since <time>         History start (UTC date, ISO timestamp or Unix milliseconds)
  --until <time>         History end (inclusive); use with --history or --since
  --coin <coins>         Filter history or current positions by market (repeatable or comma-separated)
  --side <side>          Show current long or short positions only
  --min-value <amount>   Show current positions worth at least this amount
  --sort <field>         Sort current positions: notional | pnl | roe | margin | liquidation-distance
  --limit <n>            Show at most N current positions per wallet
  --max-pages <n>        Maximum history pages per data source, fills and funding (default: 10)
  --events               Show individual fills and funding payments in history mode
  --liquidations         Show past liquidations from the ledger and fills (default: last 7 days)
  --include-counterparty Include fills where the wallet took the other side of a liquidation
  --scenario <pcts>       Calculate hypothetical price changes in percent, e.g. --scenario=-10,0,10
  --compare              Compare other wallets with the first wallet (requires two or more wallets)
  --from-file <file>     Read saved JSON snapshots offline (repeatable; requires --compare or --scenario)
  --changes              Show only changes to positions, liquidation risk, orders and balances
  --state <file>         Save change tracking state between runs (requires --changes)
  --record <file>        Append detected changes to a JSON Lines file (requires --changes)
  --liquidation-alert <pct>  Liquidation alert distance in percent (default: 10)
  --account-change <pct> Report account value changes of at least this percent (default: 5)
  --version, -v          Show CLI version
  --help, -h             Show this help message

Environment:
  HYPERLIQUID_ADDRESS    Fallback wallet address when none is passed on the CLI
`);
}

export function parseArgs(argv: string[]): CliArgs {
  const rawAddresses: string[] = [];
  let format: OutputFormat = 'table';
  let watchSec: number | null = null;
  let risk = false;
  let help = false;
  let version = false;
  const options: WalletSnapshotOptions = {};
  const historyInput: Partial<Record<'--history' | '--since' | '--until' | '--max-pages', string>> = {};
  const historyCoins: string[] = [];
  let events = false;
  const snapshotFlags: string[] = [];
  let liquidations = false;
  let scenarioInput: string | undefined;
  let includeCounterparty = false;
  let changesMode = false;
  let compare = false;
  const savedFiles: string[] = [];
  const positionInput: Parameters<typeof parsePositionFilters>[0] = {};
  const changeInput: Partial<Record<'--state' | '--record' | '--liquidation-alert' | '--account-change', string>> = {};

  // Accept --flag=value as well as --flag value.
  const tokens: string[] = [];
  for (const raw of argv) {
    const eq = raw.startsWith('--') ? raw.indexOf('=') : -1;
    if (eq > 2) {
      tokens.push(raw.slice(0, eq), raw.slice(eq + 1));
    } else {
      tokens.push(raw);
    }
  }

  for (let i = 0; i < tokens.length; i++) {
    const arg = tokens[i] ?? '';
    if (['--risk', '--orders', '--spot', '--vaults', '--all', '--fills', '--watch', '-w'].includes(arg)) {
      snapshotFlags.push(arg);
    }
    if (arg === '--changes') {
      changesMode = true;
    } else if (arg === '--state' || arg === '--record' || arg === '--liquidation-alert' || arg === '--account-change') {
      const value = tokens[++i];
      if (value === undefined || value === '' || value.startsWith('--')) {
        throw new UsageError(arg + ' requires a value.');
      }
      if (changeInput[arg] !== undefined) throw new UsageError(arg + ' can only be specified once.');
      changeInput[arg] = value;
    } else if (arg === '--history' || arg === '--since' || arg === '--until' || arg === '--max-pages') {
      const value = tokens[++i];
      if (value === undefined || value === '' || value.startsWith('--')) {
        throw new UsageError(`${arg} requires a value.`);
      }
      if (historyInput[arg] !== undefined) {
        throw new UsageError(`${arg} can only be specified once.`);
      }
      historyInput[arg] = value;
    } else if (arg === '--sort' || arg === '--side' || arg === '--min-value' || arg === '--limit') {
      const value = tokens[++i];
      if (value === undefined || value === '' || value.startsWith('--')) {
        throw new UsageError(arg + ' requires a value.');
      }
      if (positionInput[arg] !== undefined) throw new UsageError(arg + ' can only be specified once.');
      positionInput[arg] = value;
    } else if (arg === '--coin') {
      const value = tokens[++i] ?? '';
      const parts = value.split(',').map((part) => part.trim());
      if (parts.some((part) => part === '' || part.startsWith('--'))) {
        throw new UsageError('--coin requires one or more comma-separated market names.');
      }
      historyCoins.push(...parts);
    } else if (arg === '--scenario') {
      const value = tokens[++i];
      if (value === undefined || value === '' || value.startsWith('--')) throw new UsageError('--scenario requires percentage changes.');
      if (scenarioInput !== undefined) throw new UsageError('--scenario can only be specified once.');
      scenarioInput = value;
    } else if (arg === '--compare') {
      compare = true;
    } else if (arg === '--from-file') {
      const value = tokens[++i];
      if (value === undefined || value === '' || value.startsWith('--')) throw new UsageError('--from-file requires a JSON file.');
      savedFiles.push(value);
    } else if (arg === '--liquidations') {
      liquidations = true;
    } else if (arg === '--include-counterparty') {
      includeCounterparty = true;
    } else if (arg === '--events') {
      events = true;
    } else if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--version' || arg === '-v') {
      version = true;
    } else if (arg === '--risk') {
      risk = true;
    } else if (arg === '--no-hip3') {
      options.includeHip3 = false;
    } else if (arg === '--testnet') {
      options.testnet = true;
    } else if (arg === '--orders') {
      options.includeOrders = true;
    } else if (arg === '--spot') {
      options.includeSpot = true;
    } else if (arg === '--vaults') {
      options.includeVaults = true;
    } else if (arg === '--all') {
      options.includeOrders = true;
      options.includeSpot = true;
      options.includeVaults = true;
      options.fillsLimit = options.fillsLimit ?? 10;
    } else if (arg === '--fills') {
      const next = Number(tokens[++i]);
      try {
        options.fillsLimit = validateFillsLimit(next);
      } catch (err) {
        throw new UsageError(err instanceof Error ? err.message : String(err));
      }
    } else if (arg === '--timeout') {
      const next = Number(tokens[++i]);
      try {
        options.timeoutMs = validateTimeoutMs(next);
      } catch (err) {
        throw new UsageError(err instanceof Error ? err.message : String(err));
      }
    } else if (arg === '--address' || arg === '-a') {
      const val = tokens[++i] ?? '';
      for (const part of val.split(',')) {
        if (part.trim()) rawAddresses.push(part.trim());
      }
    } else if (arg === '--format' || arg === '-f') {
      const val = tokens[++i] ?? '';
      if (val !== 'table' && val !== 'json' && val !== 'csv') {
        throw new UsageError(`Unsupported format: ${val}. Use table, json, or csv.`);
      }
      format = val;
    } else if (arg === '--watch' || arg === '-w') {
      const next = Number(tokens[++i]);
      if (!Number.isFinite(next) || next < 1) {
        throw new UsageError('--watch requires a number of seconds >= 1');
      }
      watchSec = next;
    } else if (arg.startsWith('-')) {
      throw new UsageError(`Unknown flag: ${arg}`);
    } else {
      for (const part of arg.split(',')) {
        if (part.trim()) rawAddresses.push(part.trim());
      }
    }
  }

  if (rawAddresses.length === 0 && savedFiles.length === 0 && process.env.HYPERLIQUID_ADDRESS) {
    for (const part of process.env.HYPERLIQUID_ADDRESS.split(',')) {
      if (part.trim()) rawAddresses.push(part.trim());
    }
  }

  let addresses: string[] = [];
  if (!help && !version) {
    if (rawAddresses.length === 0 && savedFiles.length === 0) {
      throw new UsageError('No wallet address provided. Pass a 0x... address or set HYPERLIQUID_ADDRESS.');
    }
    try {
      addresses = dedupeAddresses(rawAddresses);
    } catch (err) {
      throw new UsageError(err instanceof Error ? err.message : String(err));
    }
  }

  let history: AccountHistoryOptions | undefined;
  let historyDurationMs: number | undefined;
  if (!help && !version && liquidations && events) {
    throw new UsageError('--events is not used with --liquidations; liquidation history already shows events.');
  }
  if (!help && !version && includeCounterparty && !liquidations) {
    throw new UsageError('--include-counterparty requires --liquidations.');
  }
  const historyMode =
    liquidations ||
    historyInput['--history'] !== undefined ||
    historyInput['--since'] !== undefined ||
    historyInput['--until'] !== undefined;
  if (!help && !version) {
    if (!historyMode) {
      if (historyCoins.length > 0 || events || historyInput['--max-pages'] !== undefined) {
        if (events || historyInput['--max-pages'] !== undefined) {
          throw new UsageError('--events and --max-pages require --history, --since, --until or --liquidations.');
        }
      }
    } else {
      if (snapshotFlags.length > 0) {
        throw new UsageError(`Account history cannot be combined with ${snapshotFlags[0]}.`);
      }
      if (historyInput['--history'] !== undefined && historyInput['--since'] !== undefined) {
        throw new UsageError('Use either --history or --since, not both.');
      }
      try {
        history = {};
        if (historyInput['--since'] !== undefined) {
          history.startTime = parseHistoryTime(historyInput['--since']);
        }
        if (historyInput['--until'] !== undefined) {
          history.endTime = parseHistoryTime(historyInput['--until']);
        }
        if (historyInput['--history'] !== undefined) {
          historyDurationMs = parseHistoryDuration(historyInput['--history']);
          history.startTime = Math.max(0, (history.endTime ?? Date.now()) - historyDurationMs);
        }
        const maxPages = historyInput['--max-pages'];
        if (maxPages !== undefined && !/^\d+$/.test(maxPages)) {
          throw new Error('--max-pages must be an integer between 1 and 100.');
        }
        history.maxPages = maxPages === undefined ? DEFAULT_HISTORY_MAX_PAGES : Number(maxPages);
        validateHistoryOptions({
          ...history,
          ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
        });
        history.testnet = Boolean(options.testnet);
        history.includeHip3 = options.includeHip3 ?? true;
        if (options.timeoutMs !== undefined) history.timeoutMs = options.timeoutMs;
        if (historyCoins.length > 0) history.coins = historyCoins;
      } catch (err) {
        throw new UsageError(err instanceof Error ? err.message : String(err));
      }
    }
  }

  if (!help && !version && !changesMode && Object.keys(changeInput).length > 0) {
    throw new UsageError('--state, --record, --liquidation-alert and --account-change require --changes.');
  }
  let changes: TrackWalletChangesOptions | undefined;
  if (changesMode && !help && !version) {
    if (historyMode) throw new UsageError('--changes cannot be combined with account history.');
    if (risk) throw new UsageError('--changes cannot be combined with --risk.');
    if (snapshotFlags.includes('--fills')) throw new UsageError('--changes cannot be combined with --fills.');
    if (!changeInput['--state'] && watchSec === null) {
      throw new UsageError('--changes requires --state <file> or --watch <seconds>.');
    }
    try {
      changes = {
        ...options,
        ...validateWalletChangeOptions({
          ...(changeInput['--liquidation-alert'] !== undefined
            ? { liquidationAlertPct: Number(changeInput['--liquidation-alert']) } : {}),
          ...(changeInput['--account-change'] !== undefined
            ? { accountChangePct: Number(changeInput['--account-change']) } : {}),
        }),
      };
      delete changes.fillsLimit;
      if (changeInput['--state']) changes.stateFile = changeInput['--state'];
      if (changeInput['--record']) changes.recordFile = changeInput['--record'];
      if (changes.stateFile && changes.recordFile && resolve(changes.stateFile) === resolve(changes.recordFile)) {
        throw new Error('The state file and recording file must be different.');
      }
    } catch (error) {
      throw new UsageError(error instanceof Error ? error.message : String(error));
    }
  }

  let positionFilters: PositionFilterOptions | undefined;
  if (!help && !version && !historyMode) {
    try {
      positionFilters = parsePositionFilters(positionInput, historyCoins);
    } catch (error) {
      throw new UsageError(error instanceof Error ? error.message : String(error));
    }
    if (changesMode && positionFilters) {
      throw new UsageError('Position filters and sorting cannot be combined with --changes.');
    }
  } else if (!help && !version && Object.keys(positionInput).length > 0) {
    throw new UsageError('--side, --min-value, --sort and --limit apply only to current positions.');
  }

  let scenarios: number[] | undefined;
  if (scenarioInput !== undefined && !help && !version) {
    if (historyMode || changesMode || snapshotFlags.length > 0) {
      throw new UsageError('--scenario supports current-position filters, --watch, --testnet, --no-hip3 and output formats only.');
    }
    try { scenarios = parseScenarios(scenarioInput); }
    catch (error) { throw new UsageError(error instanceof Error ? error.message : String(error)); }
  }

  if (!help && !version && (compare || savedFiles.length > 0)) {
    if (compare) {
      if (historyMode || changesMode || scenarioInput !== undefined || snapshotFlags.some((f) => f !== '--watch' && f !== '-w')) {
        throw new UsageError('--compare supports current-position filters, --watch, --testnet, --no-hip3, --timeout, --from-file and output formats only.');
      }
      if (savedFiles.length === 0 && addresses.length < 2) {
        throw new UsageError('--compare requires at least two different wallets.');
      }
    }
    if (savedFiles.length > 0) {
      if (!compare && scenarioInput === undefined) throw new UsageError('--from-file requires --compare or --scenario.');
      if (rawAddresses.length > 0) throw new UsageError('--from-file cannot be combined with wallet addresses.');
      const incompatible = argv.some((arg) => {
        const flag = arg.split('=')[0] ?? '';
        return ['--watch', '-w', '--testnet', '--no-hip3', '--timeout', '--address', '-a'].includes(flag);
      });
      if (incompatible) throw new UsageError('--from-file cannot be combined with wallet addresses, --watch, --testnet, --no-hip3 or --timeout.');
      try {
        const saved = loadSavedWalletSnapshots(savedFiles);
        if (compare) compareWalletPositions(saved);
      } catch (error) {
        throw new UsageError(error instanceof Error ? error.message : String(error));
      }
    }
  }

  return {
    ...(compare ? { compare } : {}),
    ...(savedFiles.length ? { savedFiles } : {}),
    ...(scenarios ? { scenarios } : {}),
    ...(positionFilters ? { positionFilters } : {}),
    ...(changes ? { changes } : {}),
    addresses, format, watchSec, risk, options, help, version,
    ...(history ? { history } : {}),
    ...(historyDurationMs !== undefined ? { historyDurationMs } : {}),
    ...(events ? { events } : {}),
    ...(liquidations ? { liquidations } : {}),
    ...(includeCounterparty ? { includeCounterparty } : {}),
  };
}

async function runHistory(args: CliArgs): Promise<void> {
  const options = { ...args.history! };
  const endTime = options.endTime ?? Date.now();
  options.endTime = endTime;
  if (args.historyDurationMs !== undefined) {
    options.startTime = Math.max(0, endTime - args.historyDurationMs);
  } else if (options.startTime === undefined) {
    options.startTime = Math.max(0, endTime - 7 * 86_400_000);
  }
  if (args.liquidations) {
    const results: LiquidationHistory[] = [];
    const liquidationOptions: LiquidationHistoryOptions = {
      testnet: Boolean(options.testnet),
      startTime: options.startTime,
      endTime,
      ...(options.coins ? { coins: options.coins } : {}),
      ...(options.includeHip3 !== undefined ? { includeHip3: options.includeHip3 } : {}),
      ...(options.maxPages !== undefined ? { maxPages: options.maxPages } : {}),
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    };
    for (const address of args.addresses) {
      results.push(await fetchLiquidationHistory(address, {
        ...liquidationOptions,
        includeCounterparty: Boolean(args.includeCounterparty),
      }));
    }
    if (args.format === 'json') {
      console.log(JSON.stringify(results.length === 1 ? results[0] : results, null, 2));
    } else if (args.format === 'csv') {
      console.log(formatLiquidationHistoryCsv(results));
      for (const result of results) {
        for (const warning of result.warnings) console.error(`Warning (${result.address}): ${warning}`);
      }
    } else {
      console.log(results.map(formatLiquidationHistoryTable).join('\n\n' + '-'.repeat(72) + '\n\n'));
    }
    return;
  }
  const histories: AccountHistory[] = [];
  // Read wallets sequentially to limit the request weight of historical queries.
  for (const address of args.addresses) {
    histories.push(await fetchAccountHistory(address, options));
  }
  if (args.format === 'json') {
    console.log(JSON.stringify(histories.length === 1 ? histories[0] : histories, null, 2));
  } else if (args.format === 'csv') {
    console.log(formatAccountHistoryCsv(histories, { events: Boolean(args.events) }));
    for (const history of histories) {
      for (const warning of history.warnings) console.error(`Warning (${history.address}): ${warning}`);
    }
  } else {
    console.log(
      histories
        .map((history) => formatAccountHistoryTable(history, { events: Boolean(args.events) }))
        .join('\n\n' + '-'.repeat(72) + '\n\n'),
    );
  }
}

async function runOnce(args: CliArgs): Promise<void> {
  if (args.changes) {
    await runChanges(args);
    return;
  }
  if (args.history) {
    await runHistory(args);
    return;
  }
  const originalSnapshots = args.savedFiles
    ? loadSavedWalletSnapshots(args.savedFiles)
    : await fetchWalletSnapshots(args.addresses, args.options);
  const filters = args.positionFilters;
  const snapshots = filters
    ? originalSnapshots.map((snapshot) => filterWalletPositions(snapshot, filters))
    : originalSnapshots;

  if (args.compare) {
    console.log(formatWalletComparisons(compareWalletPositions(snapshots), args.format));
    return;
  }

  if (args.scenarios) {
    const scenarios = args.scenarios;
    console.log(formatPositionScenarios(snapshots.map((snapshot) => calculatePositionScenarios(snapshot, scenarios)), args.format));
    return;
  }

  if (args.format === 'json') {
    if (args.risk) {
      const portfolio = aggregatePortfolioRisk(originalSnapshots);
      console.log(
        JSON.stringify(
          snapshots.length === 1
            ? { snapshot: snapshots[0], risk: portfolio.wallets[0] }
            : { snapshots, portfolio },
          null,
          2,
        ),
      );
    } else {
      console.log(JSON.stringify(snapshots.length === 1 ? snapshots[0] : snapshots, null, 2));
    }
  } else if (args.format === 'csv') {
    if (args.risk) {
      console.log(formatRiskSummaryCsv(originalSnapshots.map((s) => summariseWalletRisk(s))));
    } else {
      console.log(formatSnapshotsCsv(snapshots));
    }
  } else {
    for (let i = 0; i < snapshots.length; i++) {
      if (i > 0) console.log('\n' + '-'.repeat(72) + '\n');
      const snap = snapshots[i]!;
      console.log(formatSnapshotTable(snap));
      if (args.risk) {
        console.log(formatRiskSummaryTable(summariseWalletRisk(originalSnapshots[i]!)));
      }
    }
    if (args.risk && snapshots.length > 1) {
      console.log('\n' + '='.repeat(72) + '\n');
      console.log(formatPortfolioRiskTable(aggregatePortfolioRisk(originalSnapshots)));
    }
  }
}

let changesTracker: ReturnType<typeof createWalletChangeTracker> | undefined;
let changesCsvStarted = false;

async function runChanges(args: CliArgs): Promise<void> {
  changesTracker ??= createWalletChangeTracker(args.addresses, args.changes);
  const report = await changesTracker.poll();
  const text = formatWalletChanges(report, args.format, { csvHeader: !changesCsvStarted });
  if (args.format === 'csv') changesCsvStarted = true;
  if (text) console.log(text);
}

async function main(): Promise<void> {
  if (process.argv[2] === 'order-history') {
    try {
      await runOrderHistoryCli(process.argv.slice(3));
    } catch (error) {
      if (error instanceof OrderHistoryUsageError) throw new UsageError(error.message);
      throw error;
    }
    return;
  }
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    printHelp();
    return;
  }

  if (args.version) {
    console.log(getVersion());
    return;
  }

  if (!args.watchSec) {
    await runOnce(args);
    return;
  }

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stop = (): void => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    process.exit(0);
  };

  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  while (!stopped) {
    if (process.stdout.isTTY && !args.changes) {
      process.stdout.write('\x1Bc');
    }
    try {
      await runOnce(args);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`Poll error: ${message}`);
    }
    if (stopped) break;
    await new Promise<void>((resolve) => {
      timer = setTimeout(resolve, args.watchSec! * 1000);
    });
  }
}

function isDirectExecution(): boolean {
  try {
    const entry = process.argv[1];
    if (!entry) return false;
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  main().catch((err) => {
    const message =
      err instanceof Error
        ? err.message
        : typeof err === 'string'
          ? err
          : JSON.stringify(err) ?? String(err);
    console.error(`Error: ${message}`);
    process.exit(err instanceof UsageError ? 2 : 1);
  });
}
