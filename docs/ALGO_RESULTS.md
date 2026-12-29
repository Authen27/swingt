# The first twelve algos: results (plan step 20.2)

Run on 2026-12-25. Paper only. The full record, with every trade, is in `algo-results-2026-12-25.json`.

**None of the twelve passed.** None beat simply holding the same shares over the past year, and none did better than chance can explain.

## The one-year test (25 December 2025 to 24 December 2026)

Holding the same 49 shares equally made 0.5% after costs and tax. The Nifty 50 fell 3.2% (dividends not counted).

| | Algo | Result after costs and tax | Before them | Trades | Deepest fall | Chance it is luck | Passed |
|---|---|---|---|---|---|---|---|
| 1 | RSI divergence | 0.3% | 4.8% | 54 | 10.8% | 15% | No |
| 2 | Volume-level pullback | -2.3% | 1.6% | 39 | 15.4% | 37% | No |
| 3 | Oversold dip | -4.7% | -0.7% | 55 | 13.5% | 44% | No |
| 4 | Relative-strength leaders | -7.0% | -5.3% | 29 | 18.5% | 9% | No |
| 5 | Range low | -7.3% | -2.3% | 62 | 16.1% | 59% | No |
| 6 | Breakout and retest | -9.1% | -6.4% | 40 | 15.1% | 73% | No |
| 7 | Pullback in an uptrend | -11.8% | -5.6% | 82 | 16.8% | 66% | No |
| 8 | Average crossover | -12.3% | -10.4% | 31 | 14.3% | 60% | No |
| 9 | Squeeze | -13.4% | -11.0% | 40 | 17.0% | 93% | No |
| 10 | Volume spike | -13.9% | -11.2% | 40 | 21.4% | 90% | No |
| 11 | False break | -17.2% | -13.3% | 55 | 23.8% | 90% | No |
| 12 | 55-day breakout | -18.4% | -13.6% | 65 | 20.4% | 93% | No |

To pass, an algo needed at least 30 trades, a better result than holding, a fall of no more than 20%, and at most a 0.5% chance of luck. These marks were set before any algo existed.

## The same test after two fixes (2026-12-29)

The review of step 20.2 found two flaws in the test. Both are fixed (step 20.3), and the same rules ran again on the same prices. **Still none of the twelve passed.** Nothing about the algos, their settings or the pass mark changed, and every trade is the same.

- **Random versions** no longer buy a share that the algo's own sell rule would sell at once. That had made the random versions look worse than they are.
- **Losses** made before the tax year ends in March now lower the tax on later gains.

| Algo | Result, first run | Result, fixed | Luck, first run | Luck, fixed |
|---|---|---|---|---|
| RSI divergence | 0.3% | 1.1% | 15% | 16% |
| Volume-level pullback | -2.3% | -1.1% | 37% | 40% |
| Oversold dip | -4.7% | -4.0% | 44% | 43% |
| Range low | -7.3% | -6.1% | 59% | 54% |
| Relative-strength leaders | -7.0% | -7.0% | 9% | 42% |
| Breakout and retest | -9.1% | -8.9% | 73% | 73% |
| Pullback in an uptrend | -11.8% | -11.8% | 66% | 67% |
| Average crossover | -12.3% | -12.3% | 60% | 73% |
| Squeeze | -13.4% | -13.4% | 93% | 93% |
| Volume spike | -13.9% | -13.9% | 90% | 90% |
| False break | -17.2% | -17.2% | 90% | 90% |
| 55-day breakout | -18.4% | -18.4% | 93% | 93% |

RSI divergence now finishes ahead of holding the same shares (1.1% against 0.5%), but 16 in 100 random versions did at least as well, so it doesn't pass. The leaders' good luck score came from the flaw. "Luck" is the share of 1,000 random versions that did at least as well. The app shows the fixed figures (`worker/swingt/algo_set_test.json`). The tables around this section are the first run, as the owner saw them when choosing.

## All six years together, and what to do with each

One year is noisy, so this adds the five learning years (2021 to 2025). The gap is the algo's result minus holding the same shares, in points a year. The learning years flatter every algo, because its settings were chosen on them.

| Algo | Gap, learning years | Gap, test year | Gap, all six | Tries | Suggested | Why | Owner's decision |
|---|---|---|---|---|---|---|---|
| Volume-level pullback | 0.0 | -2.8 | -0.5 | 32 | **Keep** | Level with holding in the learning years and close in the test year. Sensitive to its settings, so it may be luck. | Keep |
| Relative-strength leaders | -1.6 | -7.6 | -2.6 | 37 | **Keep** | Second-smallest gap over six years. Its luck score was flattered by a flaw in the test (see below). | Keep |
| RSI divergence | -6.7 | -0.3 | -5.6 | 40 | **Keep** | Best in the test year, and made money in all six years. | Keep |
| Range low | -6.1 | -7.9 | -6.4 | 33 | **Keep** | Made money in all five learning years, with falls under 10%. Costs and tax were most of the loss in the test year. | Keep |
| Volume spike | -5.6 | -14.4 | -7.1 | 33 | **Drop** | Made money in every learning year, then fell 21% from its peak in the test year. | Drop |
| False break | -5.2 | -17.7 | -7.3 | 37 | **Drop** | Two good years out of six, and the deepest fall of all. | Drop |
| Oversold dip | -9.8 | -5.3 | -9.1 | 39 | **Drop** | Behind holding in all six years. | Drop |
| Average crossover | -10.4 | -12.8 | -10.8 | 20 | **Drop** | Behind holding in all six years, with few trades. | Drop |
| Breakout and retest | -11.8 | -9.6 | -11.4 | 22 | **Drop** | Behind holding in all six years. | Drop |
| Pullback in an uptrend | -13.4 | -12.4 | -13.2 | 15 | **Drop** | Behind holding in all six years. Costs alone took 6 points. Close to the Desk's pullback rule. | Drop |
| Squeeze | -18.1 | -14.0 | -17.4 | 18 | **Drop** | Behind holding in all six years. A loss or almost nothing in four of them. | Drop |
| 55-day breakout | -21.4 | -18.9 | -21.0 | 10 | **Drop** | The worst of the twelve in both tests. It follows the Desk's breakout rule. | Drop |

**Keep** means it goes on with paper trading only. The four with the smallest six-year gap are suggested. All four also failed the test, so none is suggested for real money. The owner agreed with all twelve on 2026-12-26. No algo is marked **change**: adjusting one now would fit it to a year that has already been seen.

## What this says about the Desk rules

The pullback and breakout algos follow the two rules behind the app's Signals closely. Both trailed holding in all six years, by about 13 and 21 points a year. They are not exact copies: the Desk also stops buying when the Nifty is below its 200-day average. An earlier quick test of the Desk rules themselves also lost money (see Phase 20 in the plan). Nothing has been changed there. Whether to change those rules is the owner's decision.

## How far to trust this

A separate Opus agent tried to break the results. It wrote its own version of the simulator, and all trades of all twelve algos matched. It found no use of later prices and no error that turns a fail into a pass. The plan named a Fable agent for this, but Fable needs paid usage credits, so it was not used.

What it did find:

- **One year can't prove an algo bad.** The year counts clearly against five: average crossover, squeeze, volume spike, false break and 55-day breakout. For the other seven it is inconclusive. Leaving out a single share can move a result by 7 points or more.
- **The luck test was too kind to relative-strength leaders.** Its random versions often bought shares that its own sell rule rejected the next day, so they traded about 198 times instead of 29, and costs sank them. With that corrected, its chance of luck is about 40%, not 9%. Average crossover goes from 60% to about 73%.
- **Losses were not carried over the March year end.** Tax rules allow it. With that corrected, RSI divergence makes 1.1% and beats holding, and volume-level pullback loses 1.1%. Both still fail on luck.
- **A pass is hard but possible.** A test algo that was allowed to see tomorrow's prices passed. A real edge of 2% per trade would pass about half the time.

The table above shows the results as they were run. Both flaws are fixed before the test is used again (step 20.3).

Other limits:

- **Hindsight in the share list.** It holds today's large companies, which flatters holding and the algos alike.
- **Two algos were not fully unseen.** The Desk rules had already been measured on part of 2026.
- **Two price errors were corrected before the run.** Yahoo left a false 33% fall in Trent on 1 January 2026, from its June bonus issue, and showed prices on two days without real trading.

## How the algos were chosen

Four Opus agents built one family each, in 336 logged tries, on prices that end on 24 December 2025. Their recorded commands show no use of later prices. The algos were committed to git before the test year was downloaded.
