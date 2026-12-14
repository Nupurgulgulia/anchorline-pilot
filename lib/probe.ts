import { alpaca, AlpacaError } from "./alpaca";
import { assertPaperOnly } from "./env";
import { latestPrices, getSessions } from "./market";
import { getActiveRules } from "./rules";
import { runEntries, type Book } from "./engine";
import { sessionMoments, sessionTimes } from "./calendar";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Exercise the real broker path on the PAPER account without any chance of a fill:
 * a 1-share bracket buy of SPY at half the market price, read back with its legs,
 * a duplicate submit with the same client id (must be refused), then cancel and confirm.
 */
export async function orderProbe(): Promise<{ ok: boolean; steps: string[] }> {
  assertPaperOnly();
  const steps: string[] = [];
  let ok = true;
  const check = (cond: boolean, msg: string) => { steps.push(`${cond ? "PASS" : "FAIL"} ${msg}`); if (!cond) ok = false; };
  const price = (await latestPrices(["SPY"])).SPY;
  if (!price) return { ok: false, steps: ["FAIL no SPY price"] };
  const limit = r2(price * 0.5), stop = r2(Math.min(limit * 0.97, limit - 0.01)), target = r2(Math.max(limit * 1.06, limit + 0.02));
  const clientId = `probe-${Date.now()}`;
  const body = { symbol: "SPY", qty: "1", side: "buy", type: "limit", limit_price: String(limit), time_in_force: "gtc",
    order_class: "bracket", take_profit: { limit_price: String(target) }, stop_loss: { stop_price: String(stop) }, client_order_id: clientId };
  steps.push(`SPY ${price}; probe buy 1 @ ${limit} (half price, cannot fill), stop ${stop}, target ${target}`);
  const o = await alpaca.submitOrder(body);
  check(!!o.id, `bracket order accepted by Alpaca (status ${o.status})`);
  try {
    await sleep(1500);
    const back = await alpaca.getOrder(o.id);
    const legs = back.legs ?? [];
    check(back.order_class === "bracket", `order class is bracket`);
    check(legs.some((l) => l.type === "stop" && Number(l.stop_price) === stop), `stop-loss leg attached at ${stop}`);
    check(legs.some((l) => l.type === "limit" && Number(l.limit_price) === target), `take-profit leg attached at ${target}`);
    const byId = await alpaca.orderByClientId(clientId);
    check(byId?.id === o.id, `order found again by its client id (used to recover after a crash)`);
    try {
      await alpaca.submitOrder(body);
      check(false, "duplicate submit with the same client id was refused");
    } catch (e) {
      check(e instanceof AlpacaError && e.status >= 400 && e.status < 500, `duplicate submit with the same client id refused by Alpaca (HTTP ${(e as AlpacaError).status})`);
    }
  } finally {
    const c = await alpaca.cancelOrder(o.id);
    let final = "";
    for (let i = 0; i < 10; i++) { await sleep(1000); final = (await alpaca.getOrder(o.id)).status; if (final === "canceled") break; }
    check(final === "canceled", `probe order cancelled (cancel ${c}, final status ${final})`);
    const open = (await alpaca.orders({ status: "open", symbols: "SPY" })).filter((x) => x.client_order_id === clientId);
    check(open.length === 0, "no probe order or leg left open");
  }
  return { ok, steps };
}

/** Run the real buy decision as if it were the next entry window, without writing or ordering anything. */
export async function buyPreview(): Promise<string[]> {
  assertPaperOnly();
  const { rules, version } = await getActiveRules();
  const sessions = await getSessions(new Date());
  const now = new Date();
  const next = sessions.map(sessionTimes).find((s) => s.closeUtc > now);
  if (!next) return ["no upcoming session in the calendar"];
  const at = new Date(Math.max(sessionMoments(next, rules).entryFrom.getTime() + 60_000, now.getTime()));
  const book: Book = { positions: await alpaca.positions(), openOrders: await alpaca.orders({ status: "open" }), certain: true };
  const log: string[] = [`preview as of ${at.toISOString()} (session ${next.date}), no orders, no database writes`];
  await runEntries({ rules, rulesVersion: version, sessions, book, now: at, aiHealthy: true, deadline: Date.now() + 200_000, log, preview: true });
  if (log.length === 1) log.push("no candidates in the freshness window");
  return log;
}
