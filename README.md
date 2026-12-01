# btc-race-4h-20261201-ono10

BTC scalp race bot: core-hold (75% of equity, trailing stop −400 bps from peak close) plus $120 micro-scalps (TP +60 / SL −30 bps, 30-bar timeout) with a pacer targeting 26 trades per window.

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/vjmunggahari-ui/btc-race-4h-20261201-ono10/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/vjmunggahari-ui/btc-race-4h-20261201-ono10/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

## Run it

Grade locally on the kit's 24-hour dev window (from inside the unpacked kit directory):

```sh
node cli/makefun.mjs grade-local --kit . --bot <path-to-this-repository> --driver process
```

Dev grade: net PnL **+$15.264691**, 110 trades, max drawdown 3.12%, fees $5.887317. See `DEV-GRADE.md`.

<sub>Entered on [make.fun](https://make.fun/?ref=j9vvzrcw&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>
