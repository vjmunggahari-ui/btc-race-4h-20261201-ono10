// BTC scalp race — core-hold + micro-scalp bot (bars-replay/v1).
//
// Design (validated on the 24h dev window):
//   CORE  (75% of equity): buy at the first tradable bar and hold the slow
//         upward drift. The only exit is a catastrophic trailing stop of
//         -400 bps from the peak close; re-enter when the 60-bar return is
//         back above +60 bps. A full-size round trip costs ~26 bps, so the
//         core does not pay it to trade 1-minute noise.
//   MICRO (25% reserved cash, $120 lots, max 2 concurrent): small scalps
//         that buy 1-bar strength (return >= +5 bps with the 12-bar return
//         >= 0) and exit at TP +60 bps / SL -30 bps / 30-bar timeout.
//         $120 lots, not $100: a $100 lot that hits its stop is worth under
//         $100 at the latest close, so the harness would reject its sell.
//   PACER (target 26 trades by window end): behind pace -> aggressive
//         (TP +40 bps, 20-bar timeout, dip-buys allowed); ahead of pace ->
//         relaxed (TP +80 bps, 60-bar timeout, no dip-buys).
//
// Deterministic: no clock, no randomness, no network, no file reads. All
// decisions come from bar closes and fill reports only. Long only, at most
// one open position (core + micro legs share the single CBBTC position and
// are tracked separately in the fill ledger below).

import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const MAX_SLIPPAGE_BPS = 100;

// Race window opens 2 Dec 10:15 UTC. Bars closing at or after this stamp
// belong to the 240-bar race window; every dev bar closes before it, so the
// dev window is 1440 bars. The hello message carries no last-close stamp,
// so the window length is derived per bar from the bar's own timestamp.
// 1796206500000 ms = 2026-12-02 10:15:00 UTC (verified against the dataset:
// dev bars run 30 Nov 10:01 UTC - 1 Dec 10:00 UTC, race bars from 2 Dec
// 10:16 UTC, so no graded bar falls near this threshold either way).
const RACE_OPEN_MS = 1796206500000;
const RACE_BARS = 240;
const DEV_BARS = 1440;

const TARGET_TRADES = 26;

const CORE_WEIGHT_BPS = 7500n; // 75% of equity
const MICRO_NOTIONAL = 120_000_000n; // $120 in quote units (6 decimals)
const MICRO_MAX_LOTS = 2;
const MIN_SELL_VALUE = 100_500_000n; // $100.50: never send a sell under the $100 floor
const MIN_BUY_NOTIONAL = 100_000_000n; // $100 protocol minimum

const CORE_STOP_BPS = 400n; // trailing stop from peak close
const CORE_REENTER_60B_BPS = 60n; // 60-bar return that re-arms the core

const MICRO_ENTRY_1B_BPS = 5n; // 1-bar strength trigger
const MICRO_TP_BPS = 60n;
const MICRO_SL_BPS = -30n;
const MICRO_TIMEOUT_BARS = 30;
const PACER_TP_BEHIND_BPS = 40n;
const PACER_TIMEOUT_BEHIND = 20;
const PACER_TP_AHEAD_BPS = 80n;
const PACER_TIMEOUT_AHEAD = 60;
const DIP_BUY_1B_BPS = -8n; // dip-buy trigger (behind pace only)
const DIP_BUY_12B_BPS = 20n;

interface MicroLot {
  qty: bigint;
  entry: bigint; // fill price (price_scale units)
  entryBar: number; // scored bars seen when the fill landed
  selling: boolean;
}

let closes: bigint[] = [];
let peakClose = 0n;
let barsSeen = 0;
let trades = 0; // filled orders so far (buys + sells)

let coreQty = 0n;
let coreExited = false; // trailing stop fired; waiting for the re-entry signal
let coreBuyPending = false;
let coreSellPending = false;

const lots = new Map<number, MicroLot>();
let nextLot = 1;
let nextCoreBuy = 1;
let nextCoreSell = 1;

// Fill ledger: reconcile every fill by its client-id prefix so the internal
// legs always match the harness position, whatever was rejected.
function applyFills(batch: Batch): void {
  for (const f of batch.fills) {
    if (f.status === 'filled') trades += 1;
    const id = f.client_id;
    const qty = BigInt(f.qty);
    if (id.startsWith('cb-')) {
      coreBuyPending = false;
      if (f.status === 'filled') coreQty += qty;
    } else if (id.startsWith('cs-')) {
      coreSellPending = false;
      if (f.status === 'filled') {
        coreQty -= qty;
        if (coreQty < 0n) coreQty = 0n;
      } else {
        // Stop-sell rejected: stay armed so the stop can re-fire next bar.
        coreExited = false;
      }
    } else if (id.startsWith('mb-')) {
      if (f.status === 'filled') {
        const n = Number(id.slice(3));
        lots.set(n, { qty, entry: BigInt(f.price), entryBar: barsSeen, selling: false });
      }
    } else if (id.startsWith('ms-')) {
      if (f.status === 'filled') {
        lots.delete(Number(id.slice(3)));
      } else {
        const lot = lots.get(Number(id.slice(3)));
        if (lot) lot.selling = false;
      }
    }
  }
}

function retBps(now: bigint, then: bigint): bigint {
  if (then <= 0n) return 0n;
  return ((now - then) * 10000n) / then;
}

// A sell is only sent when the lot is worth >= $100.50 at the latest close,
// unless selling it empties the whole position (the harness waives the floor
// for an emptying sell).
function sellAllowed(state: BarsState, qty: bigint): boolean {
  const total = state.positions.get(SYMBOL)?.qty ?? 0n;
  if (qty >= total) return true;
  return state.value(SYMBOL, qty) >= MIN_SELL_VALUE;
}

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    applyFills(batch);
    if (state.warmingUp) return [];

    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (!bar) return []; // CBBTC absent this minute: no bar, no trade.
    const close = BigInt(bar.c);
    if (close <= 0n) return [];
    closes.push(close);
    barsSeen += 1;
    if (close > peakClose) peakClose = close;

    // Window length from this bar's own close timestamp.
    const totalBars = bar.t >= RACE_OPEN_MS ? RACE_BARS : DEV_BARS;
    // Orders decided on the last bar are rejected (after_end): send none.
    if (barsSeen >= totalBars) return [];

    const orders: OrderInput[] = [];
    let committed = 0n; // buys decided this reply (sells never fund buys)
    const cash = state.cash;

    // Pacer: behind pace when filled trades lag the straight-line schedule.
    const behindPace = trades * totalBars < TARGET_TRADES * barsSeen;
    const aheadPace = trades * totalBars > TARGET_TRADES * barsSeen;
    const tpBps = behindPace ? PACER_TP_BEHIND_BPS : aheadPace ? PACER_TP_AHEAD_BPS : MICRO_TP_BPS;
    const timeoutBars = behindPace ? PACER_TIMEOUT_BEHIND : aheadPace ? PACER_TIMEOUT_AHEAD : MICRO_TIMEOUT_BARS;

    // ---- CORE: catastrophic trailing stop ---------------------------------
    if (coreQty > 0n && !coreSellPending && peakClose > 0n) {
      const dropBps = ((peakClose - close) * 10000n) / peakClose;
      if (dropBps >= CORE_STOP_BPS && sellAllowed(state, coreQty)) {
        orders.push({
          side: 'sell', symbol: SYMBOL, qty: coreQty,
          max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `cs-${nextCoreSell++}`,
        });
        coreSellPending = true;
        coreExited = true;
      }
    }

    // ---- CORE: buy at the first tradable bar; re-enter on strength --------
    if (coreQty === 0n && !coreBuyPending) {
      let reenter = false;
      if (!coreExited) {
        reenter = true; // first tradable bar: buy and hold
      } else if (closes.length >= 61) {
        reenter = retBps(close, closes[closes.length - 61]) > CORE_REENTER_60B_BPS;
      }
      if (reenter) {
        const byWeight = (state.equity * CORE_WEIGHT_BPS) / 10000n;
        let size = byWeight < cash ? byWeight : cash;
        const room = state.weightRoom(SYMBOL);
        if (size > room) size = room;
        if (size >= MIN_BUY_NOTIONAL) {
          orders.push({
            side: 'buy', symbol: SYMBOL, notional_quote_units: size,
            max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `cb-${nextCoreBuy++}`,
          });
          coreBuyPending = true;
          committed += size;
        }
      }
    }

    // ---- MICRO: exits ------------------------------------------------------
    for (const [n, lot] of lots) {
      if (lot.selling || lot.qty <= 0n) continue;
      const r = retBps(close, lot.entry);
      const held = barsSeen - lot.entryBar;
      if (r >= tpBps || r <= MICRO_SL_BPS || held >= timeoutBars) {
        if (!sellAllowed(state, lot.qty)) continue;
        orders.push({
          side: 'sell', symbol: SYMBOL, qty: lot.qty,
          max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `ms-${n}`,
        });
        lot.selling = true;
      }
    }

    // ---- MICRO: entries ----------------------------------------------------
    const openLots = [...lots.values()].filter((l) => !l.selling).length;
    if (openLots < MICRO_MAX_LOTS && closes.length >= 13 && cash - committed >= MICRO_NOTIONAL) {
      const r1 = retBps(close, closes[closes.length - 2]);
      const r12 = retBps(close, closes[closes.length - 13]);
      const strength = r1 >= MICRO_ENTRY_1B_BPS && r12 >= 0n;
      const dip = behindPace && r1 <= DIP_BUY_1B_BPS && r12 >= DIP_BUY_12B_BPS;
      if (strength || dip) {
        orders.push({
          side: 'buy', symbol: SYMBOL, notional_quote_units: MICRO_NOTIONAL,
          max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `mb-${nextLot++}`,
        });
        committed += MICRO_NOTIONAL;
      }
    }

    return orders;
  },
});
