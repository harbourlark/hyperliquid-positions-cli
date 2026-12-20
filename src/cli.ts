#!/usr/bin/env node
import { fetchWalletSnapshot, type WalletSnapshotOptions } from './client.js';
import { formatSnapshotsCsv, formatSnapshotTable } from './format.js';

type OutputFormat = 'table' | 'json' | 'csv';

interface CliArgs {
  addresses: string[];
  format: OutputFormat;
  watchSec: number | null;
  options: WalletSnapshotOptions;
  help: boolean;
}

function printHelp(): void {
  console.log(`hyperliquid-positions - Read-only Hyperliquid wallet & position inspector

Usage:
  hyperliquid-positions <0xAddress> [0xAddress2 ...] [options]

Options:
  --address, -a <addr>   Wallet address (repeatable or comma-separated)
  --format, -f <fmt>     Output format: table | json | csv (default: table)
  --orders               Include open orders
  --spot                 Include non-zero spot balances
  --vaults               Include active vault deposits
  --fills <n>            Include N most recent fills
  --all                  Include orders, spot balances, vaults, and 10 recent fills
  --testnet              Query Hyperliquid testnet instead of mainnet
  --watch, -w <sec>      Poll and refresh every N seconds
  --help, -h             Show this help message

Environment:
  HYPERLIQUID_ADDRESS    Fallback wallet address when none is passed on the CLI
`);
}

function parseArgs(argv: string[]): CliArgs {
  const addresses: string[] = [];
  let format: OutputFormat = 'table';
  let watchSec: number | null = null;
  let help = false;
  const options: WalletSnapshotOptions = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--help' || arg === '-h') {
      help = true;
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
      const next = Number(argv[++i]);
      if (!Number.isInteger(next) || next < 1) {
        throw new Error('--fills requires a positive integer');
      }
      options.fillsLimit = next;
    } else if (arg === '--address' || arg === '-a') {
      const val = argv[++i] ?? '';
      for (const part of val.split(',')) {
        if (part.trim()) addresses.push(part.trim());
      }
    } else if (arg === '--format' || arg === '-f') {
      const val = argv[++i] ?? '';
      if (val !== 'table' && val !== 'json' && val !== 'csv') {
        throw new Error(`Unsupported format: ${val}. Use table, json, or csv.`);
      }
      format = val;
    } else if (arg === '--watch' || arg === '-w') {
      const next = Number(argv[++i]);
      if (!Number.isFinite(next) || next < 1) {
        throw new Error('--watch requires a number of seconds >= 1');
      }
      watchSec = next;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown flag: ${arg}`);
    } else {
      for (const part of arg.split(',')) {
        if (part.trim()) addresses.push(part.trim());
      }
    }
  }

  if (addresses.length === 0 && process.env.HYPERLIQUID_ADDRESS) {
    for (const part of process.env.HYPERLIQUID_ADDRESS.split(',')) {
      if (part.trim()) addresses.push(part.trim());
    }
  }

  return { addresses, format, watchSec, options, help };
}

async function runOnce(args: CliArgs): Promise<void> {
  const snapshots = await Promise.all(
    args.addresses.map((addr) => fetchWalletSnapshot(addr, args.options)),
  );

  if (args.format === 'json') {
    console.log(JSON.stringify(snapshots.length === 1 ? snapshots[0] : snapshots, null, 2));
  } else if (args.format === 'csv') {
    console.log(formatSnapshotsCsv(snapshots));
  } else {
    console.log(snapshots.map(formatSnapshotTable).join('\n\n========================================\n\n'));
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.addresses.length === 0) {
    printHelp();
    process.exit(args.help ? 0 : 1);
  }

  await runOnce(args);

  if (args.watchSec !== null) {
    const intervalMs = args.watchSec * 1000;
    setInterval(() => {
      runOnce(args).catch((err: unknown) => {
        console.error(err instanceof Error ? err.message : String(err));
      });
    }, intervalMs);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
