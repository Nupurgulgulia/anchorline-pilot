/**
 * Some feeds hand over a section/index page (e.g. ".../contracts-list/") instead of the article.
 * An article URL has a long slug, a long number, or a file extension in its last path segment.
 */
export function isArticleUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    const last = u.pathname.replace(/\/+$/, "").split("/").pop() ?? "";
    if (/-list$|^(news|newsroom|latest-news|industry|category|tag|topics?|press-releases?)$/i.test(last)) return false;
    return last.length >= 20 || /\d{5,}/.test(last) || /\.(htm|html|txt|pdf|php|aspx?)$/i.test(last) || u.searchParams.size > 0;
  } catch { return false; }
}

/** Best link to the story: the article itself, or a search for its exact headline when the feed gave an index page. */
export function newsHref(url: string | null | undefined, headline?: string | null): string | null {
  if (isArticleUrl(url)) return url as string;
  if (!headline) return null;
  const host = (() => { try { return url ? new URL(url).hostname.replace(/^www\./, "") : ""; } catch { return ""; } })();
  return `https://www.google.com/search?q=${encodeURIComponent(`"${headline.slice(0, 120)}"${host ? " site:" + host : ""}`)}`;
}
