/**
 * The plain-words system status for the dashboards. "Running normally" only when the scheduled run finished under
 * 40 minutes ago AND the AI news reader's last check passed AND the inbox was checked in the last 90 minutes.
 */
export function healthLine(h: { lastTickAgeMin: number | null; lastInboxAgeMin: number | null; aiHealth: { ok: boolean; at: string } | null }): { ok: boolean; text: string } {
  const problems: string[] = [];
  if (h.lastTickAgeMin === null) problems.push("the scheduled run has not completed yet");
  else if (h.lastTickAgeMin >= 40) problems.push(`the last scheduled run finished ${ago(h.lastTickAgeMin)} (it should run every 5 minutes), so trades and exits may be late`);
  if (h.aiHealth === null) problems.push("the AI news reader has not been checked yet, so no new buys are made until it answers");
  else if (!h.aiHealth.ok) problems.push("the AI news reader failed on its last check, so no new buys are being made (sales and stop-losses keep running)");
  if (h.lastInboxAgeMin === null) problems.push("the inbox has not been checked yet, so emailed instructions are not being read");
  else if (h.lastInboxAgeMin >= 90) problems.push(`the inbox was last checked ${ago(h.lastInboxAgeMin)}, so new emailed instructions are not being read`);
  if (!problems.length) return { ok: true, text: `The system is running normally: last run ${ago(h.lastTickAgeMin!)}, and the AI news reader and the inbox check are working.` };
  return { ok: false, text: `Something needs a look: ${problems.join("; ")}.` };
}

function ago(min: number): string {
  if (min < 1) return "less than a minute ago";
  if (min < 90) return `${min} minute${min === 1 ? "" : "s"} ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} hours ago` : `${Math.round(h / 24)} days ago`;
}
