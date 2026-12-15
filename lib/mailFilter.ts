/**
 * The system mailbox is a personal inbox. Only two kinds of message may ever be fetched,
 * stored, logged, shown or sent to the AI:
 *   1. mail from KARTHIK_FROM (exact address), or
 *   2. mail from anyone else whose subject contains "Anchorline" (any case).
 * Mail sent by the mailbox's own address is always ignored (our own reports and alerts).
 * Everything else is never opened: the mailbox is opened read-only, other messages are
 * never fetched beyond the envelope needed to apply this rule, and nothing is marked read.
 */

export interface Envelope { uid: number; from: string; subject: string; }

/** Pull the bare address out of `"Name" <a@b.c>` or `a@b.c`, lower-cased. */
/** One address or a list (or a comma-separated string) -> bare lower-case addresses. */
export function senderList(v: string | string[]): string[] {
  return (Array.isArray(v) ? v : v.split(/[,;]+/)).map(bareAddress).filter(Boolean);
}

export function bareAddress(from: string): string {
  const m = /<([^>]+)>/.exec(from);
  return (m ? m[1] : from).trim().toLowerCase();
}

export function shouldProcess(env: { from: string; subject: string }, karthikFrom: string | string[], ownAddress: string): boolean {
  const from = bareAddress(env.from);
  const own = bareAddress(ownAddress);
  if (!from || from === own) return false;
  if (senderList(karthikFrom).includes(from)) return true;
  return /anchorline/i.test(env.subject ?? "");
}

/** The small part of an IMAP client this module uses, so tests can check exactly what is touched. */
export interface SafeImap {
  mailboxOpen(path: string, opts: { readOnly: true }): Promise<unknown>;
  search(query: object, opts: { uid: true }): Promise<number[] | false>;
  fetchEnvelopes(uids: number[]): Promise<Envelope[]>;
  fetchSource(uid: number): Promise<Buffer | string>;
}

/**
 * Return the raw source of allowed messages only, newest first. The server-side search
 * narrows to candidate messages; the envelope is then checked exactly before any body is fetched.
 */
export async function fetchAllowedMessages(client: SafeImap, args: { karthikFrom: string | string[]; ownAddress: string; since: Date; max?: number }):
  Promise<{ uid: number; from: string; subject: string; source: Buffer | string }[]> {
  await client.mailboxOpen("INBOX", { readOnly: true });
  const own = bareAddress(args.ownAddress);
  const senders = senderList(args.karthikFrom).filter((s) => s !== own);
  const terms: object[] = [...senders.map((from) => ({ from })), { subject: "Anchorline" }];
  const uids = await client.search(terms.length > 1 ? { or: terms, since: args.since } : { ...terms[0], since: args.since }, { uid: true });
  if (!uids || !uids.length) return [];
  const envelopes = await client.fetchEnvelopes(uids);
  const allowed = envelopes
    .filter((e) => shouldProcess(e, args.karthikFrom, args.ownAddress))
    .sort((a, b) => b.uid - a.uid)
    .slice(0, args.max ?? 20);
  const out = [];
  for (const e of allowed) out.push({ ...e, source: await client.fetchSource(e.uid) });
  return out;
}
