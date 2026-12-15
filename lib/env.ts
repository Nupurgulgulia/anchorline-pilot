/**
 * Environment access. Secrets are read only here and never logged.
 * The Alpaca trading base URL is hard-coded to the PAPER endpoint; there is no
 * variable that can point the system at a live account.
 */
export const ALPACA_PAPER_BASE = "https://paper-api.alpaca.markets" as const;
export const ALPACA_DATA_BASE = "https://data.alpaca.markets" as const;

function read(name: string, required = true): string {
  const v = process.env[name]?.trim();
  if (!v && required) throw new Error(`Missing environment variable ${name}`);
  return v ?? "";
}

export const env = {
  get alpacaKeyId() { return read("ALPACA_KEY_ID"); },
  get alpacaSecret() { return read("ALPACA_SECRET_KEY"); },
  /** AI provider: OpenRouter when OPENROUTER_API_KEY is set, otherwise Gemini direct. */
  get aiProvider(): "openrouter" | "gemini" { return read("OPENROUTER_API_KEY", false) ? "openrouter" : "gemini"; },
  get openrouterKey() { return read("OPENROUTER_API_KEY"); },
  get geminiKey() { return read("GEMINI_API_KEY"); },
  get geminiModel() { return read("GEMINI_MODEL", false) || "gemini-3.5-flash-lite"; },
  get databaseUrl() { return read("DATABASE_URL"); },
  get gmailAddress() { return read("GMAIL_ADDRESS"); },
  get gmailAppPassword() { return read("GMAIL_APP_PASSWORD"); },
  get reportTo() { return read("REPORT_TO"); },
  /** Every evening-report recipient (REPORT_TO may list several, comma separated). */
  get reportRecipients() { return splitAddresses(read("REPORT_TO")); },
  get karthikFrom() { return read("KARTHIK_FROM").toLowerCase(); },
  /** Every address whose authenticated email may give instructions (KARTHIK_FROM may list several). */
  get instructionSenders() { return splitAddresses(read("KARTHIK_FROM")); },
  get alertTo() { return read("ALERT_TO", false); },
  get secUserAgent() { return read("SEC_USER_AGENT"); },
  get jobSecret() { return read("JOB_SECRET"); },
  /** Anything other than an explicit "false" counts as dry run (fail safe). */
  get dryRun() { return (process.env.DRY_RUN ?? "true").trim().toLowerCase() !== "false"; },
};

/** Refuse to start against anything but the paper endpoint. */
export function assertPaperOnly(baseUrl: string = ALPACA_PAPER_BASE): void {
  if (baseUrl !== "https://paper-api.alpaca.markets") {
    throw new Error("Refusing to start: only the Alpaca PAPER API is allowed");
  }
  if (process.env.ALPACA_BASE_URL && process.env.ALPACA_BASE_URL !== ALPACA_PAPER_BASE) {
    throw new Error("Refusing to start: ALPACA_BASE_URL points somewhere other than paper");
  }
}

/** Mask anything that looks like a secret before it reaches a log, email or DB row. */
export function redact(text: string): string {
  let out = text;
  for (const name of ["ALPACA_KEY_ID", "ALPACA_SECRET_KEY", "GEMINI_API_KEY", "OPENROUTER_API_KEY", "CRONJOB_API_KEY", "DATABASE_URL", "GMAIL_APP_PASSWORD", "JOB_SECRET"]) {
    const v = process.env[name]?.trim();
    if (v && v.length >= 6) out = out.split(v).join(`[${name}]`);
  }
  return out.replace(/postgres(ql)?:\/\/[^\s"']+/gi, "[DATABASE_URL]");
}

export function splitAddresses(v: string): string[] {
  return [...new Set(v.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)))];
}
