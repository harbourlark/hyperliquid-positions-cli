import type { AccountHistory } from './history.js';

type CsvValue = string | number | boolean | null;

function csvLine(values: CsvValue[]): string {
  return values
    .map((value) => {
      if (value === null) return '';
      let text = String(value);
      if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = "'" + text;
      return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
    })
    .join(',');
}

function table(headers: string[], rows: string[][]): string[] {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  const line = (row: string[]) => row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join('  ').trimEnd();
  return [line(headers), widths.map((w) => '-'.repeat(w)).join('  '), ...rows.map(line)];
}

function amount(value: number): string {
  return value.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function precise(value: number | null): string {
  if (value === null) return '-';
  return Number(value.toPrecision(8)).toString();
}

export interface HistoryFormatOptions {
  /** Show individual fills and funding payments instead of summaries. */
  events?: boolean;
}

export function formatAccountHistoryTable(
  history: AccountHistory,
  options: HistoryFormatOptions = {},
): string {
  const lines = [
    `Wallet: ${history.address} (${history.network})`,
    `Account history: ${new Date(history.startTime).toISOString()} to ${new Date(history.endTime).toISOString()} (inclusive)`,
    '',
  ];
  if (options.events) {
    lines.push(`Events (${history.events.length})`);
    const names = new Map(history.markets.map((m) => [m.coin, m.name]));
    const recent = history.events.slice(-50);
    if (recent.length > 0) {
      lines.push(
        ...table(
          ['Time (UTC)', 'Market', 'Event', 'Size', 'Price', 'Closed PnL', 'Funding'],
          recent.map((e) =>
            e.type === 'fill'
              ? [
                  new Date(e.time).toISOString(),
                  names.get(e.coin) ?? e.coin,
                  e.direction,
                  precise(e.size),
                  precise(e.price),
                  amount(e.closedPnl),
                  '-',
                ]
              : [
                  new Date(e.time).toISOString(),
                  names.get(e.coin) ?? e.coin,
                  'Funding',
                  precise(e.positionSize),
                  '-',
                  '-',
                  precise(e.amount),
                ],
          ),
        ),
      );
    }
    if (history.events.length > recent.length) {
      lines.push('Showing the latest 50 events. Use --format csv or --format json to export all events.');
    }
  } else {
    lines.push(`Markets (${history.markets.length})`);
    if (history.markets.length === 0) {
      lines.push('  No fills or funding payments found.');
    } else {
      lines.push(
        ...table(
          ['Market', 'Type', 'Fills', 'Volume', 'Avg Buy', 'Avg Sell', 'Closed PnL', 'Funding', 'Combined'],
          history.markets.map((m) => [
            m.name,
            m.market,
            String(m.fillCount),
            amount(m.volume),
            precise(m.averageBuyPx),
            precise(m.averageSellPx),
            amount(m.closedPnl),
            amount(m.netFunding),
            amount(m.combinedPnl),
          ]),
        ),
      );
    }
    const t = history.defaultPerpTotals;
    lines.push(
      '',
      `Default perp DEX (USDC): Closed PnL ${amount(t.closedPnl)} | Funding ${amount(t.netFunding)} | Combined ${amount(t.combinedPnl)} | Volume ${amount(t.volume)}`,
    );
    if (history.defaultPerpDaily.length > 0) {
      const days = history.defaultPerpDaily.slice(-31);
      lines.push('', 'Daily default perp DEX summary (UTC)');
      lines.push(
        ...table(
          ['Date', 'Fills', 'Funding payments', 'Volume', 'Closed PnL', 'Funding', 'Combined'],
          days.map((d) => [
            d.date,
            String(d.fillCount),
            String(d.fundingCount),
            amount(d.volume),
            amount(d.closedPnl),
            amount(d.netFunding),
            amount(d.combinedPnl),
          ]),
        ),
      );
      if (days.length < history.defaultPerpDaily.length) {
        lines.push('Showing the latest 31 active days. Use --format json for all days.');
      }
    }
    lines.push('', 'Combined = closed PnL + net funding. Each market uses its own quote or collateral currency.');
  }
  for (const warning of history.warnings) lines.push(`Warning: ${warning}`);
  return lines.join('\n');
}

export function formatAccountHistoryCsv(
  histories: readonly AccountHistory[],
  options: HistoryFormatOptions = {},
): string {
  const lines: string[] = [];
  if (options.events) {
    lines.push(
      'address,network,time,type,coin,name,side,direction,price,size,notional,closed_pnl,liquidity,funding,funding_rate,order_id,trade_id,hash,complete',
    );
    for (const h of histories) {
      const names = new Map(h.markets.map((m) => [m.coin, m.name]));
      for (const e of h.events) {
        const base: CsvValue[] = [h.address, h.network, new Date(e.time).toISOString(), e.type, e.coin, names.get(e.coin) ?? e.coin];
        if (e.type === 'fill') {
          lines.push(csvLine([
            ...base, e.side, e.direction, e.price, e.size, e.notional, e.closedPnl,
            e.liquidity, null, null, e.orderId, e.tradeId, e.hash, h.complete,
          ]));
        } else {
          lines.push(csvLine([
            ...base, null, 'Funding', null, e.positionSize, null, null, null,
            e.amount, e.fundingRate, null, null, e.hash, h.complete,
          ]));
        }
      }
    }
    return lines.join('\n');
  }

  lines.push(
    'address,network,start_time,end_time,coin,name,market,fill_count,buy_size,sell_size,average_buy_px,average_sell_px,maker_fills,taker_fills,volume,closed_pnl,funding_count,funding_received,funding_paid,net_funding,combined_pnl,complete',
  );
  for (const h of histories) {
    for (const m of h.markets) {
      lines.push(csvLine([
        h.address, h.network, new Date(h.startTime).toISOString(), new Date(h.endTime).toISOString(),
        m.coin, m.name, m.market, m.fillCount, m.buySize, m.sellSize, m.averageBuyPx,
        m.averageSellPx, m.makerFills, m.takerFills, m.volume, m.closedPnl, m.fundingCount,
        m.fundingReceived, m.fundingPaid, m.netFunding, m.combinedPnl, h.complete,
      ]));
    }
    // Preserve an export row signalling incompleteness even when filters remove every row.
    if (h.markets.length === 0 && !h.complete) {
      lines.push(csvLine([
        h.address, h.network, new Date(h.startTime).toISOString(), new Date(h.endTime).toISOString(),
        ...Array<null>(17).fill(null), false,
      ]));
    }
  }
  return lines.join('\n');
}
