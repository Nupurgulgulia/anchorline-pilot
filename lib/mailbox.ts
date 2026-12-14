import { ImapFlow } from "imapflow";
import { env } from "./env";
import type { Envelope, SafeImap } from "./mailFilter";

/**
 * The only way the app opens the mailbox. INBOX is opened with EXAMINE (read-only), so the
 * server cannot set \Seen or any other flag on any message, whatever is fetched.
 * Use together with fetchAllowedMessages() from mailFilter.ts.
 */
export async function withSafeMailbox<T>(fn: (client: SafeImap) => Promise<T>): Promise<T> {
  const c = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user: env.gmailAddress, pass: env.gmailAppPassword }, logger: false });
  await c.connect();
  try {
    const safe: SafeImap = {
      mailboxOpen: (path, opts) => c.mailboxOpen(path, { readOnly: opts.readOnly }),
      search: async (query, opts) => (await c.search(query as Parameters<ImapFlow["search"]>[0], opts)) ?? false,
      async fetchEnvelopes(uids: number[]): Promise<Envelope[]> {
        const out: Envelope[] = [];
        for await (const m of c.fetch(uids, { uid: true, envelope: true }, { uid: true })) {
          const f = m.envelope?.from?.[0];
          out.push({ uid: m.uid, from: f?.address ?? "", subject: m.envelope?.subject ?? "" });
        }
        return out;
      },
      async fetchSource(uid: number) {
        const m = await c.fetchOne(String(uid), { source: true }, { uid: true });
        return (m && m.source) || "";
      },
    };
    return await fn(safe);
  } finally {
    await c.logout().catch(() => {});
  }
}
