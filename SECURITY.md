# Security Policy

## Read-only design

`hyperliquid-positions-cli` queries Hyperliquid's public read-only `info` endpoints through `@siebly/hyperliquid-api`. It never requests, stores, or transmits private keys, wallet mnemonics, or API secrets.

## Guidance for authenticated exchange workflows

If you extend this project or build authenticated automation on top of Siebly SDKs:

- Test on Hyperliquid testnet first.
- Use a dedicated **Hyperliquid approved API wallet** (agent wallet) rather than your main wallet private key, and rotate it regularly.
- Never grant **withdrawal permission** to a key or wallet used by a bot or monitoring tool.
- For centralised exchange API keys (Binance, Bybit, OKX, Bitget, KuCoin, Gate.io, Coinbase, Kraken, HTX), always enforce **strict IP whitelists** and grant only the **minimum permissions** needed for the required capabilities (for example, read-only permissions for portfolio monitoring and never withdrawal permissions unless strictly required).
- Keep secrets in environment variables or a dedicated secrets manager; never commit keys to source control.

## Reporting a vulnerability

Please open a private security advisory on GitHub or report the issue via [https://github.com/harbourlark/hyperliquid-positions-cli/security](https://github.com/harbourlark/hyperliquid-positions-cli/security).
