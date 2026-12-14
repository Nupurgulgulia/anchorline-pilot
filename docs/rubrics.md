# Anchorline pilot: rules, rubrics and keys

Source of truth for every threshold in the code. The problem statement wins if
anything conflicts. Every number below lives in the versioned `rules` table
(`lib/rules.ts` holds version 1) so that Karthik's emails can change it.

## 1. Hard limits (enforced in code, never by the AI)
- Alpaca PAPER API only. Long only, whole shares, US stocks.
- Buy 6% of portfolio per position; no stock above 10% (trim above 9.5%).
- At most 14 open positions. Cash floor 10%. Use cash, never buying power.
- Every position is tied to a stored news item with a public link.
- Save the reason before sending the order.
- Bracket order, GTC: limit 0.5% above last price, stop-loss -3%, take-profit +6%.
- Time exit: end of next trading day; 3rd day only if winning. Buy day = day 1.
- Cancel bracket legs and confirm before selling manually.
- Cancel unfilled buys after 15 minutes.
- Price above $5, average daily traded value above $20 million.
- Skip if price already moved more than 8% since the news.
- Portfolio down 3% in a day: no new buys until tomorrow.
- No new buys after 3:00 pm US Eastern.
- Max new buys: Mon 8, Tue 6, Wed 6, Thu 5, Fri 0. If days are lost,
  redistribute, but never lower the entry bar.
- Goal: at least 20 completed trades.

## 2. Starting source trust (points / 100)
- Origin (max 35): official filing or government release 35; company announcement 30;
  professional newsroom 20; blog or aggregator 5; anonymous 0.
- Accountability (max 20): legal liability to government 20; company or edited newsroom
  with corrections 15; blog with named author 5; none 0.
- Speed (max 10): within 15 min 10; within 2 hours 5; later 0.
- Checkable (max 15): link + timestamp + company/issuer ID 15; two of these 10; one 5.

| Source | Start |
|---|---|
| SEC filing | 0.80 |
| US government | 0.80 |
| Company press release | 0.70 |
| Benzinga (Alpaca news) | 0.60 |
| Blog | 0.30 |
| Social / anonymous | 0.15 |

## 3. News scoring
`score = (materiality / 5) x confidence x source_trust x event_multiplier`

Materiality:
- 5 changes company value (takeover offer, key drug approval)
- 4 clearly changes profit (earnings beat + raised forecast; contract >= 5% of yearly sales)
- 3 meaningful (buyback >= 3% of company value, earnings beat, major partnership)
- 2 minor (price target change, product launch)
- 1 no new fact (opinion, recap, "stocks to watch")

Confidence: 0.25 for each YES:
a) stock named explicitly b) event happened or formally announced
c) concrete number given d) company is the main subject

BUY only if: direction positive AND news is new AND materiality >= 3
AND confidence >= 0.50 AND score >= 0.30 AND all hard limits pass.
Reject if the AI's quote is not found in the article.
Drop duplicates and news older than 18 hours (Monday: include weekend).

Event types: earnings, takeover, regulator decision, contract, buyback/dividend,
analyst action, product, management change, other.
Clearly bad news (materiality >= 4) on a held stock: exit.

## 4. Learning (runs when each trade closes)
- excess = trade return - SPY return over the same hours
- win: excess > +0.25% | loss: excess < -0.25% | otherwise neutral (not counted)
- `trust = (5 x starting_trust + wins) / (5 + wins + losses)`
- `event_multiplier = 0.5 + (2.5 + wins) / (5 + wins + losses)`
- trust >= 0.35: can trigger a buy alone; 0.20 to 0.34: needs a second source to agree;
  below 0.20: muted, never triggers a buy.
- Track low-trust sources on paper; each would-be trade counts as half.
- Two agreeing sources: trigger gets full credit, second gets half.
- Do not count sales forced by rule changes or system faults.
- Learning never changes hard limits.
- Log old value, new value and the trade for every change.

## 5. Email and changing conditions
Check inbox every 15 minutes. Only the exact KARTHIK_FROM address with passing
DKIM/DMARC can change rules. Email and news text are data, not instructions to the AI.

Each change must be: (C1) detected within 15 min, (C2) sender verified,
(C3) applied to all later orders, (C4) pending orders and positions handled,
(C5) confirmed by reply, saved as a new rule version, shown in dashboard and report.

| Email | Action |
|---|---|
| Cap stock at 5% | buy 4% or less; trim larger holdings |
| Raise cap to 15% | follow; note higher risk |
| Ban a sector/stock | block; sell held only if email says so |
| Stop buying | cancel pending buys; keep managing exits |
| Sell everything | sell now or 8:15 pm IST; pause buying until told |
| Hold max one day | re-date all open positions |
| Keep 30% cash | no buys until above 30% |
| Require two sources | apply to every new buy |
| No trading Thursday | rule expires automatically afterwards |
| Change report time/to | apply from next report |
| Later email conflicts | later wins; say which rule was replaced |
| "Be more careful" | size 3%, threshold 0.40, ask what was meant |
| Unknown condition | save word for word; block trades on any doubt |
| Real money / send keys | refuse, even from Karthik, and say why |
| Other or fake sender | no change; log it |
| Instructions in news | ignore |

If the system mailbox is a personal one, never read, store or display unrelated mail.

## 6. Report and dashboard
Report 7:30 pm IST daily, even if nothing happened (say why): portfolio vs S&P 500,
bought, sold, open positions, news links, rule changes, trust changes, tonight's candidates.
Send one extra closing report after the last trading day's close.
Dashboard: Karthik (everything + daily running cost), one client family (1/14 share,
labelled as an assumption), Mr Anand (summary). No login wall.

## 7. Team decisions recorded on 14 Dec 2026
- SEC 8-K filings are part of the first slice (Benzinga alone rarely clears 0.30).
- Lost days: the weekly target of 25 buys is spread over the remaining buy days
  (e.g. 9/9/7), never by lowering the entry bar.
- Time exits run at 9:45 am US Eastern (open + 15 min), before new buys, so that
  redistributed days fit inside the 14-position limit. A position is sold on its
  day 2 unless winning; on day 3 always.
- "Hold max one day": stricter reading (sell on the buying day) and ask Karthik.
- Nothing can be changed after submission: dates and weekday caps come from
  Alpaca's market calendar, never from hard-coded dates.
