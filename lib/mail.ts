import nodemailer from "nodemailer";
import { env, redact } from "./env";
import { kvGet, kvSet } from "./ops";

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;
function smtp() {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: "smtp.gmail.com", port: 465, secure: true,
      auth: { user: env.gmailAddress, pass: env.gmailAppPassword },
      connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
    });
  }
  return transport;
}

/** Send with retries. Text is passed through redact() so no secret can ever leave in an email. */
export async function sendMail(args: { to: string | string[]; subject: string; text: string; html?: string; inReplyTo?: string; references?: string }) {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await smtp().sendMail({
        from: `Anchorline Pilot <${env.gmailAddress}>`,
        to: args.to, subject: redact(args.subject), text: redact(args.text), html: args.html ? redact(args.html) : undefined,
        inReplyTo: args.inReplyTo, references: args.references,
      });
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw last;
}

/** Alert subjects read like a person wrote them: no brackets or prefixes, and always mention Anchorline. */
export function alertSubject(subject: string): string {
  const s = subject.replace(/^\s*\[[^\]]*\]\s*/, "").trim();
  return /anchorline/i.test(s) ? s : `Anchorline needs a look — ${s.charAt(0).toLowerCase()}${s.slice(1)}`;
}

/**
 * Alert the team (ALERT_TO, never Karthik). Throttled: the same alert key at most once per
 * 60 minutes so a stuck failure cannot flood the mailbox or hit Gmail's daily limit.
 */
export async function alertTeam(key: string, subject: string, text: string): Promise<void> {
  const to = env.alertTo;
  if (!to) return;
  try {
    const last = await kvGet<string>(`alert:${key}`);
    if (last && Date.now() - new Date(last).getTime() < 60 * 60000) return;
    await kvSet(`alert:${key}`, new Date().toISOString());
  } catch { /* DB down: still try to send */ }
  try { await sendMail({ to, subject: alertSubject(subject), text }); } catch { /* nothing more we can do */ }
}
