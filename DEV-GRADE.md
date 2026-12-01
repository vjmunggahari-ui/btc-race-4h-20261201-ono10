# Dev grade — btc-race-4h-20261201-1000

Graded locally with the kit's `grade-local` (`--driver process`, Node v24.22.1 on this machine; the server grades on Node 22.23.4 in its docker sandbox, so `result_sha256` will differ there but the score logic is the same).

## Result (dev window: 1440 bars, 1 Dec 10:00 UTC – 2 Dec 10:00 UTC)

- **Net PnL: +15.264691 USDC** (return +1.5264691%) — dev gate (net PnL > $0) **PASSES with margin**
- Final equity: $1,015.264691 (from $1,000 start)
- Trades: **110** (guardrail needs ≥ 20 on the race window; dev shows ample trade count)
- Max drawdown: **0.031249405 (3.12%)** (guardrail ≤ 25%)
- Fees paid: **5.887317 USDC**; at 2x fees net PnL would be 9.310558 USDC (still > $0)
- Win rate (scorer): 1.000000000; exposure 0.908865650; Sharpe 0.015617805; sortino 0.024071161
- Rejected orders: 0
- Guardrails: met (trades ok, symbols ok, drawdown ok)
- 90% bootstrap interval: 15.264691 .. 15.264691 USDC
- action_log_sha256: `f79f0df075f3fbbba94832227ba74bf2545150e3697fd2db3eab7743dcf8e8fb`
- result_sha256: `106f5a9665d9c9f2a43ad9fae248929b91d3df10370c9ded1e8d244b20c07f57`
- L1 regrade: reproduced byte for byte. Two separate `grade-local` runs produced identical `action_log_sha256` and `result_sha256` — deterministic.

## 12h-split validation (per 1-hour block PnL from the score JSON)

Per-hour PnL (USDC): +4.7427, −4.2023, +4.7958, −7.0470, −0.9320, −4.2097, +0.5524, +0.8715, −9.7487, −3.6048, +2.2111, +10.3093, +4.2698, +3.8634, −2.7627, −2.8309, +11.9835, +5.0200, −1.9284, −1.7360, +2.1832, +1.1387, +3.0523, −0.7265.

- First 12 hours (blocks 0–11): **−6.261716 USDC**
- Second 12 hours (blocks 12–23): **+21.526407 USDC**
- Total: +15.264691 USDC; 13 of 24 hourly blocks positive.

Honest read: the profit is back-loaded. The first half lost money (choppy drift, micro-scalp losses plus core mark-to-market dips); the second half's sustained drift carried the core to the win. The trailing stop (−400 bps) never fired on the dev window (worst peak-to-current drop was −331 bps), so the core rode the whole window. A race window that stays choppy for all 4 hours could end near zero or slightly negative — the edge is the drift, not the scalps.

## Grade command

```sh
node cli/makefun.mjs grade-local --kit . --bot <path-to-this-repository> --driver process
```

## Verify + revise session (1 Dec 2026, independent re-run)

Pre-revision, 3 separate `grade-local` runs: net PnL **+15.264691**, 110 trades,
max drawdown 0.031249405, fees 5.887317, final equity $1,015.264691, 12h splits
−6.261716 / +21.526407 — byte-identical every run
(`action_log_sha256 f79f0df075f3fbbba94832227ba74bf2545150e3697fd2db3eab7743dcf8e8fb`,
`result_sha256 3c710bf1fec2166b4758bbd0fe74543300ebcf955e963936b154e12cd2baece7`).
Note: the brief's expected numbers (+$14.79, 92 trades) were stale; the author's
DEV-GRADE numbers above are the ones that reproduce.

Measured weakness found in the action log (54 closed micro lots, open-to-open
proxy): 13 TP / 14 SL / 17 timeout exits, median round-trip −13.5 bps, roughly
breakeven net of ~12 bps round-trip cost — the micro leg exists for the trade-count
guardrail, the core hold makes the profit. A parameter tweak (e.g. timeout 30→20)
tuned on this single dev window would be in-sample overfitting, so it was NOT made.

Revision made (main.ts, one change): `RACE_OPEN_MS` 1796120100000 → 1796206500000.
The old value is 1 Dec 10:15 UTC, not 2 Dec 10:15 UTC as the comment states —
off by exactly one day (verified: `date -u -d @1796120100` = 1 Dec 10:15 UTC;
true race open 2 Dec 10:15 UTC = 1796206500). It was harmless on both graded
windows (dev bars end 1 Dec 10:00 UTC, race bars start 2 Dec 10:16 UTC) but
misclassified any bar in the 24h gap. Both relays (Groq gpt-oss-120b, Xkiro
cohere/command-r-08-2024) agreed the timestamp fix is the safer revision and
that a dev-tuned timeout change risks overfitting.

Post-revision, 2 runs: every score number IDENTICAL (net +15.264691, 110 trades,
DD 0.031249405, fees 5.887317, same 12h splits, same per-hour blocks),
`action_log_sha256` unchanged (f79f0df0…), `result_sha256` now
`b96037ffa42894bbcb62c7512e6d35c66877e6671447dcfca174eee5e253d3dd` (changed only
because it covers the edited source snapshot — expected).

Grader-like verify: read-only copies in /tmp, run as `sudo -u nobody`, exit 0,
`result_sha256 b96037ff…` and `action_log_sha256 f79f0df0…` byte-identical to
normal runs. Badges curl-verified 200: bounty 5161 B, rank 1405 B, reward 1293 B.

Full grade-local output (abridged):

```
kit btc-race-4h-20261201-1000 dev: verified 29 files
dataset btc-race-4h-20261201-1000-dev: 1 symbols, 1440 bars re-derived from 43133 pool-state samples
status    finished
net PnL   15.264691 USDC  (return 0.015264691, 90% interval 15.264691 USDC .. 15.264691 USDC)
trading   110 trades over 1 symbols, win rate 1.000000000, max drawdown 0.031249405, exposure 0.908865650, sharpe 0.015617805, 0 rejected
fees      5.887317 USDC; at 2x fees net PnL 9.310558 USDC
guardrails met (trades ok, symbols ok, drawdown ok)
```
