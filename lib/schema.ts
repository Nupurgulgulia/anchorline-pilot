/** Database schema (single source of truth). Safe to run repeatedly. */
const schemaSql = `-- Anchorline pilot schema. Safe to run repeatedly (IF NOT EXISTS everywhere).

CREATE TABLE IF NOT EXISTS sources (
  key            text PRIMARY KEY,           -- benzinga, sec_8k, company_pr, us_gov, blog, social
  name           text NOT NULL,
  starting_trust numeric NOT NULL,
  wins           numeric NOT NULL DEFAULT 0, -- may be fractional (half credit)
  losses         numeric NOT NULL DEFAULT 0,
  current_trust  numeric NOT NULL,
  enabled        boolean NOT NULL DEFAULT true,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS event_multipliers (
  event_type text PRIMARY KEY,
  wins       numeric NOT NULL DEFAULT 0,
  losses     numeric NOT NULL DEFAULT 0,
  multiplier numeric NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS trust_history (
  id         bigserial PRIMARY KEY,
  kind       text NOT NULL,                  -- source | event
  key        text NOT NULL,
  old_value  numeric NOT NULL,
  new_value  numeric NOT NULL,
  credit     numeric NOT NULL,               -- 1 or 0.5
  outcome    text NOT NULL,                  -- win | loss
  trade_id   bigint,
  shadow_id  bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS news_items (
  id           bigserial PRIMARY KEY,
  source_key   text NOT NULL REFERENCES sources(key),
  external_id  text NOT NULL,
  url          text NOT NULL,
  headline     text NOT NULL,
  body         text NOT NULL DEFAULT '',
  symbols      text[] NOT NULL DEFAULT '{}',
  published_at timestamptz NOT NULL,
  fetched_at   timestamptz NOT NULL DEFAULT now(),
  status       text NOT NULL DEFAULT 'new',  -- new | read | skipped | error | duplicate
  skip_reason  text,
  ai_attempts  int NOT NULL DEFAULT 0,
  UNIQUE (source_key, external_id)
);
CREATE INDEX IF NOT EXISTS news_items_status_idx ON news_items (status, published_at);
CREATE INDEX IF NOT EXISTS news_items_url_idx ON news_items (url);

CREATE TABLE IF NOT EXISTS signals (
  id            bigserial PRIMARY KEY,
  news_id       bigint NOT NULL REFERENCES news_items(id),
  symbol        text,
  event_type    text,
  direction     text,                        -- positive | negative | neutral
  materiality   int,
  is_new        boolean,
  conf_named    boolean, conf_happened boolean, conf_number boolean, conf_main boolean,
  confidence    numeric,
  source_trust  numeric,
  event_mult    numeric,
  score         numeric,
  quote         text,
  reason        text,
  status        text NOT NULL,               -- candidate | rejected | bought | exit_signal | shadow
  reject_reason text,
  rules_version int,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (news_id, symbol)
);
CREATE INDEX IF NOT EXISTS signals_status_idx ON signals (status, created_at);

CREATE TABLE IF NOT EXISTS trades (
  id               bigserial PRIMARY KEY,
  trade_date       date NOT NULL,            -- US Eastern trading date of the buy decision
  symbol           text NOT NULL,
  signal_id        bigint REFERENCES signals(id),
  news_id          bigint REFERENCES news_items(id),
  second_signal_id bigint REFERENCES signals(id),
  source_key       text,
  second_source_key text,
  event_type       text,
  reason           text NOT NULL,
  quote            text,
  news_url         text NOT NULL,
  score            numeric,
  rules_version    int NOT NULL,
  client_order_id  text NOT NULL UNIQUE,
  alpaca_order_id  text,
  qty_planned      int NOT NULL,
  limit_price      numeric NOT NULL,
  stop_price       numeric NOT NULL,
  target_price     numeric NOT NULL,
  status           text NOT NULL,            -- submitting | pending | open | closing | closed | cancelled | failed | dry_run
  qty_filled       int NOT NULL DEFAULT 0,
  buy_price        numeric,
  buy_time         timestamptz,
  buy_day          date,                     -- trading date of the fill (day 1)
  exit_by          date,
  sell_price       numeric,
  sell_time        timestamptz,
  sell_reason      text,                     -- stop | target | time | bad_news | trim | rule_change | sell_all | system_fault | manual
  pnl_usd          numeric,
  pnl_pct          numeric,
  spy_return_pct   numeric,
  excess_pct       numeric,
  outcome          text,                     -- win | loss | neutral | excluded
  learned          boolean NOT NULL DEFAULT false,
  note             text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (trade_date, symbol)
);
CREATE INDEX IF NOT EXISTS trades_status_idx ON trades (status);

CREATE TABLE IF NOT EXISTS orders (
  alpaca_order_id text PRIMARY KEY,
  client_order_id text,
  trade_id        bigint REFERENCES trades(id),
  parent_id       text,
  symbol          text NOT NULL,
  side            text NOT NULL,
  type            text,
  order_class     text,
  qty             numeric,
  filled_qty      numeric,
  filled_avg_price numeric,
  status          text NOT NULL,
  submitted_at    timestamptz,
  filled_at       timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  raw             jsonb
);

CREATE TABLE IF NOT EXISTS rules (
  version      int PRIMARY KEY,
  data         jsonb NOT NULL,
  changed_by   text NOT NULL,                -- seed | email:<id> | expiry
  summary      text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS emails (
  id           bigserial PRIMARY KEY,
  message_id   text NOT NULL UNIQUE,
  uid          bigint,
  from_addr    text,
  subject      text,
  received_at  timestamptz,
  auth_ok      boolean,
  is_karthik   boolean NOT NULL DEFAULT false,
  class        text,                         -- rule_change | question | act | info | ignored | refused
  body_excerpt text,                         -- only stored for Karthik's verified mail
  action_taken text,
  rules_version int,
  replied      boolean NOT NULL DEFAULT false,
  status       text NOT NULL DEFAULT 'new',  -- new | done | error
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS snapshots (
  id          bigserial PRIMARY KEY,
  taken_at    timestamptz NOT NULL DEFAULT now(),
  equity      numeric NOT NULL,
  cash        numeric NOT NULL,
  spy_price   numeric,
  positions   int,
  kind        text NOT NULL DEFAULT 'tick'   -- tick | close | start
);
CREATE INDEX IF NOT EXISTS snapshots_time_idx ON snapshots (taken_at);

CREATE TABLE IF NOT EXISTS runs (
  id         bigserial PRIMARY KEY,
  job        text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at   timestamptz,
  success    boolean,
  summary    text,
  error      text
);
CREATE INDEX IF NOT EXISTS runs_job_idx ON runs (job, started_at DESC);

CREATE TABLE IF NOT EXISTS ai_calls (
  id            bigserial PRIMARY KEY,
  called_at     timestamptz NOT NULL DEFAULT now(),
  purpose       text NOT NULL,
  model         text NOT NULL,
  input_tokens  int NOT NULL DEFAULT 0,
  output_tokens int NOT NULL DEFAULT 0,
  cost_usd      numeric NOT NULL DEFAULT 0,
  ok            boolean NOT NULL,
  error         text
);

CREATE TABLE IF NOT EXISTS job_locks (
  name       text PRIMARY KEY,
  holder     text NOT NULL,
  expires_at timestamptz NOT NULL
);

-- One row per (trading date, task) so each daily task runs once, and a missed one is retried.
CREATE TABLE IF NOT EXISTS daily_tasks (
  trade_date date NOT NULL,
  task       text NOT NULL,
  done_at    timestamptz NOT NULL DEFAULT now(),
  detail     text,
  PRIMARY KEY (trade_date, task)
);

CREATE TABLE IF NOT EXISTS kv (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shadow_trades (
  id          bigserial PRIMARY KEY,
  signal_id   bigint NOT NULL UNIQUE REFERENCES signals(id),
  symbol      text NOT NULL,
  source_key  text NOT NULL,
  event_type  text,
  entry_time  timestamptz NOT NULL,
  entry_price numeric,
  exit_time   timestamptz,
  exit_price  numeric,
  excess_pct  numeric,
  outcome     text,
  learned     boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS company_info (
  symbol      text PRIMARY KEY,
  cik         text,
  name        text,
  sic         text,
  sic_desc    text,
  adv_usd     numeric,
  adv_date    date,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Result of the last "does this news link open?" check (null = never checked).
ALTER TABLE news_items ADD COLUMN IF NOT EXISTS link_ok boolean;
`;
export default schemaSql;
