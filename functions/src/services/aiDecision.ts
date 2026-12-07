// Store short, explicitly selected facts about a choice, never the prompt,
// scraped page, full provider response, or raw error.
export const REVIEW_LIMIT = 60;
export const ALTERNATIVES_LIMIT = 30;
export const CORRECTION_LIMIT = 1000;

export interface DecisionFact { label: string; value: string }
export interface AiDecision {
  subject: string;
  choice: string;
  facts: DecisionFact[];
  sourceUrl?: string;
  alternatives?: string[];
  alternativeCount?: number;
}

export function reviewText(value: string, limit = 200): string {
  const text = value.replace(/\s+/g, " ").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

export function reviewUrl(value: string, base?: string): string | undefined {
  try {
    const url = new URL(value, base);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return undefined;
    url.search = "";
    url.hash = "";
    return url.href.length <= 1000 ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function reviewSource(value: string, base?: string): { sourceUrl: string } | Record<string, never> {
  const sourceUrl = reviewUrl(value, base);
  return sourceUrl ? { sourceUrl } : {};
}
