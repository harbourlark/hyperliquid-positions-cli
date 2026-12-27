import { RestClient } from '@siebly/hyperliquid-api';
import { MAX_TIMEOUT_MS } from './validation.js';

export type HyperliquidNetwork = 'mainnet' | 'testnet';

const clientCache = new Map<HyperliquidNetwork, RestClient>();
const spotPairNameCache = new Map<HyperliquidNetwork, Promise<Map<string, string>>>();

export function getHyperliquidRestClient(testnet = false): RestClient {
  const network: HyperliquidNetwork = testnet ? 'testnet' : 'mainnet';
  const existing = clientCache.get(network);
  if (existing) return existing;

  // The SDK default request timeout is 10 s; raise it so --timeout values above
  // 10 s are honoured. Each call is still bounded by withTimeout().
  const client = new RestClient({ testnet }, { timeout: MAX_TIMEOUT_MS });
  clientCache.set(network, client);
  return client;
}

/**
 * Map spot pair indexes (`@156`) to `BASE/QUOTE` names (`USOL/USDC`) from spot metadata.
 * Pairs whose canonical name is already a pair name (PURR/USDC) are not included.
 */
export function getSpotPairNames(testnet = false): Promise<Map<string, string>> {
  const network: HyperliquidNetwork = testnet ? 'testnet' : 'mainnet';
  const cached = spotPairNameCache.get(network);
  if (cached) return cached;

  const pending = getHyperliquidRestClient(testnet)
    .getSpotMetadata()
    .then((meta) => {
      const tokens = new Map(meta.tokens.map((t) => [t.index, t.name]));
      const names = new Map<string, string>();
      for (const pair of meta.universe) {
        const base = tokens.get(pair.tokens[0]);
        const quote = tokens.get(pair.tokens[1]);
        if (pair.name.startsWith('@') && base && quote) {
          names.set(pair.name, `${base}/${quote}`);
        }
      }
      return names;
    })
    .catch((err: unknown) => {
      spotPairNameCache.delete(network);
      throw err;
    });
  spotPairNameCache.set(network, pending);
  return pending;
}

export function clearClientCache(): void {
  clientCache.clear();
  spotPairNameCache.clear();
}

export function getCachedNetworks(): HyperliquidNetwork[] {
  return [...clientCache.keys()];
}
