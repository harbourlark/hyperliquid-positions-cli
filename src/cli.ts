#!/usr/bin/env node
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
import { dedupeAddresses, validateFillsLimit, validateTimeoutMs } from './validation.js';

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
    if (arg === '--help' || arg === '-h') {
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

  if (rawAddresses.length === 0 && process.env.HYPERLIQUID_ADDRESS) {
    for (const part of process.env.HYPERLIQUID_ADDRESS.split(',')) {
      if (part.trim()) rawAddresses.push(part.trim());
    }
  }

  let addresses: string[] = [];
  if (!help && !version) {
    if (rawAddresses.length === 0) {
      throw new UsageError('No wallet address provided. Pass a 0x... address or set HYPERLIQUID_ADDRESS.');
    }
    try {
      addresses = dedupeAddresses(rawAddresses);
    } catch (err) {
      throw new UsageError(err instanceof Error ? err.message : String(err));
    }
  }

  return { addresses, format, watchSec, risk, options, help, version };
}

async function runOnce(args: CliArgs): Promise<void> {
  const snapshots = await fetchWalletSnapshots(args.addresses, args.options);

  if (args.format === 'json') {
    if (args.risk) {
      const portfolio = aggregatePortfolioRisk(snapshots);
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
      console.log(formatRiskSummaryCsv(snapshots.map((s) => summariseWalletRisk(s))));
    } else {
      console.log(formatSnapshotsCsv(snapshots));
    }
  } else {
    for (let i = 0; i < snapshots.length; i++) {
      if (i > 0) console.log('\n' + '-'.repeat(72) + '\n');
      const snap = snapshots[i]!;
      console.log(formatSnapshotTable(snap));
      if (args.risk) {
        console.log(formatRiskSummaryTable(summariseWalletRisk(snap)));
      }
    }
    if (args.risk && snapshots.length > 1) {
      console.log('\n' + '='.repeat(72) + '\n');
      console.log(formatPortfolioRiskTable(aggregatePortfolioRisk(snapshots)));
    }
  }
}

async function main(): Promise<void> {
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
    if (process.stdout.isTTY) {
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
