# Anchorline pilot

A news-driven trading pilot for Anchorline Capital. It reads US company news, decides which stocks to buy and sell, and trades an **Alpaca paper account** (practice money, no real money) on its own. It runs unattended from 14 to 18 December 2026.

**Who decides what:** the AI only reads the news and returns structured data. Plain code then applies the rules, sizes each trade and places the orders. The AI can never place an order, change a rule or see a key.

- Live app: https://anchorline-pilot-mesa-8ce2.vercel.app
- Dashboards: [/karthik](https://anchorline-pilot-mesa-8ce2.vercel.app/karthik) (everything), [/family](https://anchorline-pilot-mesa-8ce2.vercel.app/family) (how the 14 family portfolios work, with totals only, and a link to one representative family's page; each family's own page opens only with its own link, which carries a random key, so the pages cannot be guessed), [/anand](https://anchorline-pilot-mesa-8ce2.vercel.app/anand) (summary). No login. All three are read-only.

---

## How it works

Every 5 minutes during US market hours (8:00 pm to 2:30 am IST), one scheduled run does this:

1. **Collect news.** It pulls Benzinga news (through Alpaca) and SEC 8-K filings (EDGAR), and drops duplicates.
2. **Read news (AI).** Gemini `gemini-3.5-flash-lite`, called through OpenRouter, reads each item. It returns the stock, event type, direction, materiality (1–5), confidence (0–1) and an exact quote from the article.
   - Code checks that the quote really appears in the article.
   - Code checks that the stock is one the article is about.
   - News text is treated as data. An instruction hidden in an article is ignored, and the self-test checks this.
3. **Score.** `score = (materiality / 5) × confidence × source trust × event multiplier`.
   - A buy needs materiality ≥ 3, confidence ≥ 0.5 and score ≥ 0.30.
   - A source below 0.35 trust needs a second source before it can trigger a buy.
4. **Check the trade (code).** A stock is skipped if any of these is true:
   - price under $5, or less than $20M traded per day;
   - the price has already moved more than 8% since the news;
   - the news link doesn't open, or the stock is not US-listed;
   - it is banned, or the daily buy limit is reached;
   - buying it would leave less than 10% in cash, or make more than 14 open positions;
   - a market-wide brake is on.
5. **Buy.** Each position is 6% of the account, capped at 10% per stock. The order is a limit order at most 0.5% above the price, sent to Alpaca as a **bracket order**: the stop-loss (3% below the order price) and take-profit (+6%) sit at the broker, so they still work if our system is down. The order price is the most the system will pay; the actual fill is often a little lower, so the stop usually ends up about 1.5–3% below the price paid. (This is disclosed, not changed: the stop is never wider than 3%.) If the order hasn't filled after 15 minutes, it is cancelled.
6. **Sell.**
   - **Time:** at 9:45 am ET, before any new buys, on day 2 after the buy (the buy day is day 1), and always by day 3.
   - **Bad news:** when clearly negative news about a held stock arrives.
   - **Trim:** when a holding grows above 9.5% of the account.
   - **End of week:** on the last trading day, every position is sold.
7. **Learn.** Each closed trade is compared with SPY over the same time. More than 0.25% better is a win, more than 0.25% worse is a loss, anything in between is neutral.
   - Source trust becomes `(5 × starting trust + wins) / (5 + wins + losses)`.
   - The event multiplier becomes `0.5 + (2.5 + wins) / (5 + wins + losses)`.
   - Learning changes only these two numbers, never the hard limits. Trades closed by a rule change, a sell-everything request, a fault or a trim are left out.
   - "Shadow trades" track signals that were skipped for low trust, so those sources can still earn trust.

**Pacing.** About 25 buys are planned across the week (Mon 8, Tue 6, Wed 6, Thu 5, Fri 0), and the aim is at least 20 completed trades. The market calendar comes from Alpaca, so holidays and half-days are handled with no hard-coded dates. Buys missed on one day are spread over the days left.

**Evening report.** It is emailed every trading day at 7:30 pm IST (Karthik can change the time). It covers the portfolio against SPY, trades with their reasons and news links, holdings, rule changes and running cost.


## The 14 families

The brief says Anchorline manages the savings of 14 families, but gives no names, amounts or preferences. So `lib/families.ts` defines 14 **illustrative (fictional) profiles**, and the dashboard labels them as such. Each family has:
- a risk appetite (very conservative to aggressive);
- a goal and a time horizon;
- the amount it committed to the $100,000 pilot (bolder families committed more);
- a loss limit;
- what it won't invest in (for example biotech, defence, oil and gas, mining, crypto-linked companies, or stocks under a set price).

**How trades are split.** There is one paper account, so the system doesn't trade separately per family.
- Each trade is split between the families whose preferences allow it, in proportion to the money each committed.
- No family ever holds more than its own money. If the eligible families are fully invested, the rest goes to the others, and this is flagged on the page.
- A stock's industry comes from its SEC record.
- The family figures always add up to the account.
- Privacy: /family shows no family's holdings or amounts. Each family's page (`/family/N?k=<key>`) opens only with that family's own key (32 random characters, created once and stored in the database, never in git); without it the page reports "not found". No logins or passwords.

## Karthik's emails (rule changes)

The system mailbox is opened **read-only** (IMAP EXAMINE), so nothing is ever marked as read.

**Which emails are looked at.** The search runs on the mail server. Only two kinds of email are ever fetched:
- email from `KARTHIK_FROM`;
- email from someone else whose subject contains "Anchorline".

Every other email is never opened, stored, logged or sent to the AI. Email from the mailbox's own address is ignored.

**Proving the sender.** An email from Karthik's address must also pass Google's own `Authentication-Results` check: DMARC pass, or DKIM/SPF pass for his domain. If it fails:
- it is refused and logged without its body;
- the team gets an alert;
- no rule changes.

An "Anchorline" email from anyone else is logged as ignored and can never change anything.

**Applying a change.**
1. The AI turns Karthik's words into a list of changes on known settings, for example: per-stock cap, stop buying or resume, sell everything, ban a stock or sector, no-trade dates, hold time, entry bar, report time and recipients. Anything else becomes a free-text condition, checked before every buy.
2. Code applies each change. If a change would break a hard limit, it is refused with a reason. The other changes still go through.
3. A new **rules version** is saved, with who changed it and why. It takes effect from the next run, within 5 minutes during market hours.
4. A confirmation reply goes to Karthik within 15 minutes, saying what changed, what was already in force and what was refused.

**Hard limits no email can relax:**
- at least 10% in cash;
- at most 14 positions;
- stop-loss 3% below the order price, so never wider than 3% below the price paid (often 1.5–3%, because the fill can be below the order price);
- hold for at most 3 trading days;
- each buy no bigger than 6%;
- the entry bar can be raised but never lowered.

## Unattended running and failure handling

No changes are possible after submission, so the system is built to recover on its own.

- **Scheduling.** cron-job.org calls four jobs:
  - tick: every 5 minutes in the market window, every 30 minutes otherwise;
  - inbox: every 15 minutes;
  - health: twice an hour.
- **Health job.** If no run has succeeded for 40 minutes, it emails the team and runs the missed work itself. It also clears locks left by crashed runs.
- **No double orders.** Each order has a fixed client order ID, and Alpaca refuses a reused one. The database allows one trade per stock per day, and a run lock stops two runs overlapping.
- **Fail safe.** If the AI, news or data fail, no new buys are made. Exits still run, and the stop-losses are always held at Alpaca. Failures email `ALERT_TO`, which goes to the team and never to Karthik.
- **Paper only.** The Alpaca paper URL is hard-coded, and the system refuses to start against any other.
- **Secrets.** Secrets are never logged, emailed or committed. All messages pass through a redactor.

## Stack and running cost

| Part | Service | Cost |
|---|---|---|
| App and jobs | Next.js on Vercel (Hobby) | $0 |
| Database | Neon Postgres (free plan) | $0 |
| Scheduler | cron-job.org | $0 |
| Broker and market data | Alpaca paper + free data | $0 |
| News reading | Gemini `gemini-3.5-flash-lite` via OpenRouter ($0.30 / $2.50 per million tokens) | about $0.20–1.00 per day |
| Email | Gmail SMTP/IMAP (app password) | $0 |

Running cost is shown per day on `/karthik`.

## Settings (Vercel → Project → Settings → Environment Variables)

See `.env.example`. Never put real values in the repo.

| Name | What it is |
|---|---|
| `ALPACA_KEY_ID`, `ALPACA_SECRET_KEY` | Alpaca **paper** keys |
| `OPENROUTER_API_KEY` | AI access through OpenRouter. If not set, `GEMINI_API_KEY` is used to call Google directly. |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
| `DATABASE_URL` | Neon connection string (added by the Vercel Neon integration) |
| `GMAIL_ADDRESS`, `GMAIL_APP_PASSWORD` | System mailbox and its app password |
| `REPORT_TO` | Who gets the evening report |
| `KARTHIK_FROM` | The only address allowed to change rules |
| `ALERT_TO` | Failure alerts for the team |
| `SEC_USER_AGENT` | "Name email" for SEC EDGAR |
| `JOB_SECRET` | Long random string. cron-job.org sends it as `Authorization: Bearer …` |
| `CRONJOB_API_KEY` | Only needed to create the cron jobs (`cron_setup`) |
| `DRY_RUN` | `true` runs everything except sending orders |

## Admin actions

Each action is a POST to `/api/admin/<action>` with `Authorization: Bearer $JOB_SECRET`:

| Action | What it does |
|---|---|
| `migrate` | Creates the tables and the first rules version |
| `selftest` | Checks every connection, including the paper account number. The mailbox is opened read-only and no messages are read. |
| `status` | Counts and the latest runs |
| `env` | Setting names only, never values |
| `cron_setup`, `cron_check` | Creates or checks the four cron-job.org jobs |
| `order_probe` | Places a 1-share bracket order at half price (it can't fill), checks its legs and duplicate refusal, then cancels it |
| `preview` | Shows what the next buy run would do, without orders or database writes |
| `testmail`, `report`, `alert` | Send test emails |
| `requeue` | Re-reads news items that produced no signals |
| `protection` | Read-only: stop-loss coverage of every position, legs included |
| `trade_links` | Read-only: the news link each trade shows, and whether it opens now |
| `fix_news_link` | Replaces one trade's news link (`?symbol=&from=&to=`), only if exactly one trade has the old link and the new one opens |
| `exit_preview` | Read-only: what the time-exit rules would sell at the morning or late slot (`?slot=`), and why |
| `report_html` | Read-only: the evening report as it would be sent now |
| `quote_misses` | Read-only: stories rejected for "quote not found" and where the match broke |
| `report_since` | Read-only: the time the next evening report will cover from |

Jobs can also be run by hand: `GET /api/jobs/tick|inbox|health?wait=1` with the same header.

## Development

```
npm install
npm test          # 243 unit tests in 21 files (rules, scoring, sizing, exits and retries, exit day count, overdue watchdog, trims,
                  #   learning, mail filter, inbox and email safety, email conditions, report, links, protection, sell-by,
                  #   health line, family privacy and access keys, quote check, date format, cron plan)
# Safe manual checks that change no live rules: scripts/safe-tests.md
npm run build
```

Code layout:

| Folder | What is in it |
|---|---|
| `lib/` | All logic |
| `app/api/jobs` | Scheduled jobs |
| `app/api/admin` | Admin actions |
| `app/karthik`, `app/family`, `app/anand` | The three dashboards |
| `docs/rubrics.md` | The grading rubrics |

## Known limits

In plain English, the things a reader should know:

- **The real stop can be 1.5 to 3% below the price paid.** The stop-loss is set 3% below the order (limit) price. The order price is the most the system will pay, and the actual purchase price is often a little lower, so the stop usually sits about 1.5–3% below the price paid. This is disclosed, not changed.
- **Two trades can come from one story.** One piece of news can name two companies, for example the buyer and the company being bought (AstraZeneca and Rhythm Pharmaceuticals on 15 Dec). Each is scored and checked on its own, so both can be bought.
- **News comes from two places only:** Alpaca's news feed (Benzinga) and SEC 8-K filings. Press-release wires and government sites are set up as sources with trust levels, but nothing fetches them yet.
- **The quote must appear word for word.** The AI has to quote the article exactly. Only formatting is evened out (HTML codes, spaces and line breaks, quote-mark and dash styles, table separators). If the AI drops a bracket such as "(NYSE: CVI)" or changes a word, the story is rejected even when the news is real.
- **Talks versus deals.** The AI can score "in talks to acquire" news as a takeover. The confidence score and the second-source rule limit this. Karthik can ban rumour-based buys by email.
- **News links come from the feed.** The link shown is the address the news provider gave, replaced by a headline search only if the system's own check found it does not open. A provider can give a working address that is a list page; this happened once (BA) and was corrected by hand to Boeing's own release with the guarded admin action `fix_news_link`.
- **Failed exits are retried, not forced.** If a time exit cannot cancel the stop and target first, nothing is sold that run (the stop stays at Alpaca) and the next run, 5 minutes later, tries again. 30 minutes before the close, anything still held on its last allowed day is sold and the team is emailed.
- **Free-text conditions use the AI.** A condition Karthik writes in his own words is checked by the AI before each buy (once per stock per day) and can block buys. General requests like "be more careful" become a concrete rule instead.
- **News source hiccups.** A slow SEC request is retried once. One source failing alerts the team only after 3 failed runs in a row; both failing alerts at once.
- **Not investment advice.** Paper trading only.
