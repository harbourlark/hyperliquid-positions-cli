import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink, appendFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { OpenOrder } from '@siebly/hyperliquid-api';
import { fetchWalletSnapshots, type NormalizedPosition, type WalletSnapshot, type WalletSnapshotOptions } from './client.js';
import { dedupeAddresses } from './validation.js';

export type WalletChangeCategory =
  | 'position'
  | 'liquidation'
  | 'order'
  | 'spot'
  | 'vault'
  | 'account';

export interface WalletChange {
  time: string;
  address: string;
  network: WalletSnapshot['network'];
  category: WalletChangeCategory;
  action: string;
  asset: string;
  previous: string | number | null;
  current: string | number | null;
  delta: number | null;
  description: string;
}

export interface WalletChangeOptions {
  /** Report when a position enters this percentage distance from its liquidation price (default: 10). */
  liquidationAlertPct?: number;
  /** Report cumulative account value changes of at least this percentage (default: 5). */
  accountChangePct?: number;
}

export interface WalletState {
  version: 1;
  scope: string;
  savedAt: string;
  wallets: WalletSnapshot[];
  /** Account values at the last reported account change, keyed by lowercase address. */
  accountBaselines: Record<string, number>;
}

export interface WalletChangeReport {
  initial: boolean;
  previousAt: string | null;
  fetchedAt: string;
  wallets: string[];
  changes: WalletChange[];
}

export interface TrackWalletChangesOptions extends WalletSnapshotOptions, WalletChangeOptions {
  /** JSON file preserving the baseline between runs. */
  stateFile?: string;
  /** Append detected changes to this JSON Lines file. */
  recordFile?: string;
}

function record<T>(items: readonly T[] | undefined, key: (item: T) => string): Map<string, T> {
  return new Map((items ?? []).map((item) => [key(item), item]));
}

function clean(value: number): number {
  return Number(value.toPrecision(12));
}

export function validateWalletChangeOptions(options: WalletChangeOptions): Required<WalletChangeOptions> {
  const liquidationAlertPct = options.liquidationAlertPct ?? 10;
  const accountChangePct = options.accountChangePct ?? 5;
  if (!Number.isFinite(liquidationAlertPct) || liquidationAlertPct <= 0 || liquidationAlertPct > 100) {
    throw new Error('liquidationAlertPct must be greater than 0 and no more than 100.');
  }
  if (!Number.isFinite(accountChangePct) || accountChangePct <= 0) {
    throw new Error('accountChangePct must be a positive finite number.');
  }
  return { liquidationAlertPct, accountChangePct };
}

function liquidationDistance(position: NormalizedPosition): number | null {
  if (
    position.markPx === null ||
    position.markPx <= 0 ||
    position.liquidationPx === null
  ) return null;
  return Math.abs(position.markPx - position.liquidationPx) / position.markPx * 100;
}

export function diffWalletSnapshots(
  previous: readonly WalletSnapshot[],
  current: readonly WalletSnapshot[],
  options: WalletChangeOptions = {},
  accountBaselines: Record<string, number> = {},
): WalletChange[] {
  const config = validateWalletChangeOptions(options);
  const changes: WalletChange[] = [];
  const before = record(previous, (wallet) => wallet.address.toLowerCase());

  for (const wallet of current) {
    const old = before.get(wallet.address.toLowerCase());
    if (old && old.network !== wallet.network) {
      throw new Error('Cannot compare wallet snapshots from different networks.');
    }
    const add = (
      category: WalletChangeCategory,
      action: string,
      asset: string,
      previousValue: WalletChange['previous'],
      currentValue: WalletChange['current'],
      description: string,
      delta: number | null = null,
    ): void => {
      changes.push({
        time: wallet.fetchedAt,
        address: wallet.address,
        network: wallet.network,
        category,
        action,
        asset,
        previous: previousValue,
        current: currentValue,
        delta: delta === null ? null : clean(delta),
        description,
      });
    };

    if (!old) {
      add('account', 'added', '', null, wallet.accountValue, 'Wallet added to the tracked set.');
      continue;
    }

    const checkLiquidation = (position: NormalizedPosition, prior?: NormalizedPosition): void => {
      const distance = liquidationDistance(position);
      if (distance === null) return;
      const priorDistance = prior ? liquidationDistance(prior) : null;
      const near = distance <= config.liquidationAlertPct;
      const wasNear = priorDistance !== null && priorDistance <= config.liquidationAlertPct;
      if (near && (!wasNear || (prior && prior.side !== position.side))) {
        const rounded = Number(distance.toFixed(2));
        add(
          'liquidation',
          'near',
          position.coin,
          priorDistance === null ? null : Number(priorDistance.toFixed(2)),
          rounded,
          `Position is ${rounded}% from its liquidation price.`,
        );
      } else if (!near && wasNear) {
        const rounded = Number(distance.toFixed(2));
        add(
          'liquidation',
          'recovered',
          position.coin,
          priorDistance === null ? null : Number(priorDistance.toFixed(2)),
          rounded,
          `Position moved outside the liquidation alert threshold.`,
        );
      }
    };

    const oldPositions = record(old.positions, (p) => p.coin);
    const positions = record(wallet.positions, (p) => p.coin);
    for (const [coin, position] of positions) {
      const prior = oldPositions.get(coin);
      if (!prior) {
        add('position', 'opened', coin, 0, position.size,
          `Opened ${position.side} position of ${position.size}.`, position.size);
      } else if (prior.side !== position.side) {
        add('position', 'reversed', coin, prior.size, position.size,
          `Reversed from ${prior.side} ${prior.size} to ${position.side} ${position.size}.`);
      } else if (prior.size !== position.size) {
        const action = position.size > prior.size ? 'increased' : 'reduced';
        add('position', action, coin, prior.size, position.size,
          `${position.side} position ${action} from ${prior.size} to ${position.size}.`,
          position.size - prior.size);
      }
      if (prior && prior.leverage !== position.leverage) {
        add('position', 'leverage', coin, prior.leverage, position.leverage,
          `Leverage changed from ${prior.leverage} to ${position.leverage}.`);
      }
      checkLiquidation(position, prior);
    }
    for (const [coin, prior] of oldPositions) {
      if (!positions.has(coin)) {
        add('position', 'closed', coin, prior.size, 0,
          `Closed ${prior.side} position of ${prior.size}.`, -prior.size);
      }
    }

    const assetName = (coin: string): string =>
      wallet.spotPairNames?.[coin] ?? old.spotPairNames?.[coin] ?? coin;

    if (old.openOrders && wallet.openOrders) {
      const orderKey = (order: OpenOrder): string => String(order.oid);
      const oldOrders = record(old.openOrders, orderKey);
      const orders = record(wallet.openOrders, orderKey);
      for (const [id, order] of orders) {
        const prior = oldOrders.get(id);
        if (!prior) {
          add('order', 'opened', assetName(order.coin), null, Number(order.sz),
            `New ${order.side === 'B' ? 'buy' : 'sell'} order ${id}: ${order.sz} at ${order.limitPx}.`);
        } else if (Number(prior.sz) !== Number(order.sz) || Number(prior.limitPx) !== Number(order.limitPx)) {
          add('order', 'changed', assetName(order.coin), Number(prior.sz), Number(order.sz),
            `Order ${id} changed from ${prior.sz} at ${prior.limitPx} to ${order.sz} at ${order.limitPx}.`,
            Number(order.sz) - Number(prior.sz));
        }
      }
      for (const [id, prior] of oldOrders) {
        if (!orders.has(id)) {
          add('order', 'no longer open', assetName(prior.coin), Number(prior.sz), null,
            `Order ${id} is no longer open (filled, cancelled or otherwise removed).`);
        }
      }
    }

    const compareBalances = (
      category: 'spot' | 'vault',
      priorBalances: Map<string, number>,
      balances: Map<string, number>,
    ): void => {
      for (const key of new Set([...priorBalances.keys(), ...balances.keys()])) {
        const prior = priorBalances.get(key) ?? 0;
        const next = balances.get(key) ?? 0;
        if (prior !== next) {
          add(category, 'changed', key, prior, next,
            `${category === 'spot' ? 'Spot balance' : 'Vault equity'} changed from ${prior} to ${next}.`,
            next - prior);
        }
      }
    };
    if (old.spotBalances && wallet.spotBalances) {
      compareBalances(
        'spot',
        new Map(old.spotBalances.map((b) => [b.coin, Number(b.total)])),
        new Map(wallet.spotBalances.map((b) => [b.coin, Number(b.total)])),
      );
    }
    if (old.vaultDeposits && wallet.vaultDeposits) {
      compareBalances(
        'vault',
        new Map(old.vaultDeposits.map((v) => [v.vaultAddress.toLowerCase(), Number(v.equity)])),
        new Map(wallet.vaultDeposits.map((v) => [v.vaultAddress.toLowerCase(), Number(v.equity)])),
      );
    }

    const baseline = accountBaselines[wallet.address.toLowerCase()] ?? old.accountValue;
    const delta = wallet.accountValue - baseline;
    if (baseline !== 0 && Math.abs(delta / baseline) * 100 >= config.accountChangePct) {
      add('account', 'value changed', '', baseline, wallet.accountValue,
        `Account value changed by ${(delta / Math.abs(baseline) * 100).toFixed(2)}%.`, delta);
    } else if (baseline === 0 && wallet.accountValue !== 0) {
      add('account', 'value changed', '', baseline, wallet.accountValue,
        `Account value changed from 0 to ${wallet.accountValue}.`, delta);
    }
  }

  const currentAddresses = new Set(current.map((wallet) => wallet.address.toLowerCase()));
  for (const old of previous) {
    if (!currentAddresses.has(old.address.toLowerCase())) {
      throw new Error(`Current data is missing wallet ${old.address}.`);
    }
  }
  return changes;
}

export function updateWalletState(
  previous: WalletState | null,
  current: WalletSnapshot[],
  scope: string,
  options: WalletChangeOptions = {},
): { state: WalletState; report: WalletChangeReport } {
  if (previous && previous.scope !== scope) {
    throw new Error('The saved state uses different wallets, network or data options. Use a different state file or restore the original options.');
  }
  const changes = previous
    ? diffWalletSnapshots(previous.wallets, current, options, previous.accountBaselines)
    : [];
  const accountBaselines: Record<string, number> = {};
  for (const wallet of current) {
    const key = wallet.address.toLowerCase();
    const changed = changes.some((c) =>
      c.address.toLowerCase() === key && c.category === 'account' && c.action === 'value changed');
    const baseline = previous?.accountBaselines[key];
    accountBaselines[key] = !changed && baseline !== undefined ? baseline : wallet.accountValue;
  }
  const fetchedAt = new Date().toISOString();
  return {
    state: { version: 1, scope, savedAt: fetchedAt, wallets: current, accountBaselines },
    report: {
      initial: previous === null,
      previousAt: previous?.savedAt ?? null,
      fetchedAt,
      wallets: current.map((wallet) => wallet.address),
      changes,
    },
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWallet(value: unknown): value is WalletSnapshot {
  if (!isObject(value)) return false;
  const optionalArrays = ['openOrders', 'spotBalances', 'vaultDeposits'];
  return (
    typeof value.address === 'string' &&
    (value.network === 'mainnet' || value.network === 'testnet') &&
    typeof value.accountValue === 'number' &&
    Array.isArray(value.positions) &&
    value.positions.every((p: unknown) =>
      isObject(p) &&
      typeof p.coin === 'string' &&
      (p.side === 'LONG' || p.side === 'SHORT') &&
      typeof p.size === 'number' &&
      typeof p.leverage === 'string') &&
    optionalArrays.every((key) =>
      value[key] === undefined ||
      (Array.isArray(value[key]) && (value[key] as unknown[]).every(isObject)))
  );
}

export async function readWalletState(path: string): Promise<WalletState | null> {
  let content: string;
  try {
    content = await readFile(path, 'utf8');
  } catch (error) {
    if (isObject(error) && error.code === 'ENOENT') return null;
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error(`Invalid wallet state file: ${path}.`);
  }
  if (
    !isObject(parsed) ||
    parsed.version !== 1 ||
    typeof parsed.scope !== 'string' ||
    typeof parsed.savedAt !== 'string' ||
    !Array.isArray(parsed.wallets) ||
    !parsed.wallets.every(isWallet) ||
    !isObject(parsed.accountBaselines) ||
    !Object.values(parsed.accountBaselines).every((v) => typeof v === 'number' && Number.isFinite(v))
  ) {
    throw new Error(`Invalid or unsupported wallet state file: ${path}.`);
  }
  return {
    version: 1,
    scope: parsed.scope,
    savedAt: parsed.savedAt,
    wallets: parsed.wallets,
    accountBaselines: Object.fromEntries(
        Object.entries(parsed.accountBaselines).map(([key, value]) => [key, Number(value)]),
      ),
  };
}

async function saveWalletState(path: string, state: WalletState): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, 'wx', 0o600);
    try {
      await file.writeFile(JSON.stringify(state, null, 2) + '\n');
    } finally {
      await file.close();
    }
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

/** Create a stateful tracker for repeated polling or separate scheduled runs. */
export function createWalletChangeTracker(
  addresses: readonly string[],
  options: TrackWalletChangesOptions = {},
): { poll(): Promise<WalletChangeReport> } {
  const wallets = dedupeAddresses(addresses);
  if (wallets.length === 0) throw new Error('At least one Hyperliquid wallet address is required');
  validateWalletChangeOptions(options);
  const stateFile = options.stateFile ? resolve(options.stateFile) : undefined;
  const recordFile = options.recordFile ? resolve(options.recordFile) : undefined;
  if (stateFile && recordFile && stateFile === recordFile) {
    throw new Error('The state file and recording file must be different.');
  }
  const scope = JSON.stringify({
    wallets: wallets.map((w) => w.toLowerCase()).sort(),
    testnet: Boolean(options.testnet),
    hip3: options.includeHip3 ?? true,
    orders: Boolean(options.includeOrders),
    spot: Boolean(options.includeSpot),
    vaults: Boolean(options.includeVaults),
  });
  let memory: WalletState | null = null;
  let running = false;

  return {
    async poll() {
      if (running) throw new Error('A wallet change poll is already running.');
      running = true;
      let lockPath: string | undefined;
      try {
        if (stateFile) {
          await mkdir(dirname(stateFile), { recursive: true, mode: 0o700 });
          const candidate = `${stateFile}.lock`;
          try {
            const lock = await open(candidate, 'wx', 0o600);
            lockPath = candidate;
            try {
              await lock.writeFile(String(process.pid) + '\n');
            } finally {
              await lock.close();
            }
          } catch (error) {
            if (isObject(error) && error.code === 'EEXIST') {
              throw new Error(`Wallet state is locked by another process: ${candidate}. Remove the lock only if that process has stopped.`);
            }
            throw error;
          }
        }
        const previous = stateFile ? await readWalletState(stateFile) : memory;
        if (previous && previous.scope !== scope) {
          throw new Error('The saved state uses different wallets, network or data options. Use a different state file or restore the original options.');
        }
        const current = await fetchWalletSnapshots(wallets, options);
        const next = updateWalletState(previous, current, scope, options);
        if (recordFile && next.report.changes.length > 0) {
          await mkdir(dirname(recordFile), { recursive: true, mode: 0o700 });
          await appendFile(
            recordFile,
            next.report.changes.map((change) => JSON.stringify(change)).join('\n') + '\n',
            { mode: 0o600 },
          );
        }
        if (stateFile) await saveWalletState(stateFile, next.state);
        memory = next.state;
        return next.report;
      } finally {
        try {
          if (lockPath) await unlink(lockPath);
        } finally {
          running = false;
        }
      }
    },
  };
}

type ChangeValue = string | number | null;
const columns = ['time', 'address', 'network', 'category', 'action', 'asset', 'previous', 'current', 'delta', 'description'] as const;

function csvValue(value: ChangeValue): string {
  if (value === null) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

export function formatWalletChanges(
  report: WalletChangeReport,
  format: 'table' | 'json' | 'csv' = 'table',
  options: { csvHeader?: boolean } = {},
): string {
  if (format === 'json') return JSON.stringify(report);
  if (format === 'csv') {
    const lines = report.changes.map((change) => columns.map((column) => csvValue(change[column])).join(','));
    if (options.csvHeader !== false) lines.unshift(columns.join(','));
    return lines.join('\n');
  }
  if (report.initial) {
    return `${report.fetchedAt} Saved initial state for ${report.wallets.length} wallet${report.wallets.length === 1 ? '' : 's'}.`;
  }
  if (report.changes.length === 0) return `${report.fetchedAt} No wallet changes.`;
  return [
    'Time (UTC) | Wallet | Category | Asset | Change',
    ...report.changes.map((c) =>
      [c.time, c.address, c.category, c.asset || '-', c.description].join(' | ')),
  ].join('\n');
}
