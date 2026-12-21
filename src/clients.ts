import { RestClient } from '@siebly/hyperliquid-api';

export type HyperliquidNetwork = 'mainnet' | 'testnet';

const clientCache = new Map<HyperliquidNetwork, RestClient>();

export function getHyperliquidRestClient(testnet = false): RestClient {
  const network: HyperliquidNetwork = testnet ? 'testnet' : 'mainnet';
  const existing = clientCache.get(network);
  if (existing) return existing;

  const client = new RestClient({ testnet });
  clientCache.set(network, client);
  return client;
}

export function clearClientCache(): void {
  clientCache.clear();
}

export function getCachedNetworks(): HyperliquidNetwork[] {
  return [...clientCache.keys()];
}
