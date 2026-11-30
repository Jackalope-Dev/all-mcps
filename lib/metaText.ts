/**
 * Length-capping for <title> and meta description text. Search engines show
 * these as written, so a cut ends on a sentence, clause or word boundary and
 * never trails off mid-word with an ellipsis.
 */

/** The root layout's title template appends this (app/layout.tsx). */
const SITE_SUFFIX = ' | AllMCPs';
/** Rough width at which Bing and Google start truncating a title. */
const MAX_TITLE = 65;

/** A sentence end: the punctuation stays in the head. */
const SENTENCE_END = /[.!?](?=\s)/g;
/** Strong clause breaks: "Title: subtitle", "A - B", "A — B", "A; B". */
const STRONG_BREAK = /[:;](?=\s)|\s[-–—|](?=\s)/g;
/** Weaker breaks a description may also end on: list commas, asides. */
const SOFT_BREAK = /,(?=\s)|\s\(/g;

/**
 * Words a cut must not end on ("Guide to the", "Tools and", "for Every"):
 * connectors, determiners and question words that promise more to come.
 */
const DANGLING_WORD =
  /\s+(?:a|about|across|all|an|and|any|as|at|between|but|by|each|every|for|from|how|in|into|its|of|off|on|or|our|over|per|than|that|the|their|this|through|to|under|via|vs\.?|what|when|where|which|who|why|with|without|your|&)$/i;
const TRAILING_PUNCT = /[\s,;:|\-–—(]+$/;

function trimDangling(text: string): string {
  let out = text;
  let prev = '';
  while (out !== prev) {
    prev = out;
    out = out.replace(TRAILING_PUNCT, '').replace(DANGLING_WORD, '');
  }
  return out;
}

/** End index (exclusive) of the last head ending on `re` that fits in `max`. */
function lastBreak(
  text: string,
  re: RegExp,
  max: number,
  keepMatch: boolean,
): number {
  let end = -1;
  for (const m of text.slice(0, max + 1).matchAll(re)) {
    const at = keepMatch ? m.index + m[0].length : m.index;
    if (at <= max) end = at;
  }
  return end;
}

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Cut at the last whole word that fits, dropping dangling connectors. */
export function clampAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  // One char past the limit, so a word that ends exactly at `max` survives.
  const window = text.slice(0, max + 1);
  const lastSpace = window.lastIndexOf(' ');
  if (lastSpace <= 0) return text.slice(0, max);
  return trimDangling(window.slice(0, lastSpace));
}

/**
 * Cap a title at `max` chars: on a sentence end or strong break ("Title:
 * subtitle") when that keeps most of it, else at the last whole word.
 */
export function clampTitle(text: string, max: number): string {
  const clean = collapse(text);
  if (clean.length <= max) return clean;
  const min = Math.floor(max * 0.6);
  const sentence = lastBreak(clean, SENTENCE_END, max, true);
  const strong = lastBreak(clean, STRONG_BREAK, max, false);
  if (Math.max(sentence, strong) >= min) {
    return sentence >= strong
      ? clean.slice(0, sentence)
      : trimDangling(clean.slice(0, strong));
  }
  return clampAtWord(clean, max);
}

/**
 * Cap a description at `max` chars without a mid-word cut or ellipsis, and
 * close it with a period when the cut left none. Ends on the last sentence
 * that keeps most of the budget, else a later clause break (a comma, dash or
 * aside), else a shorter whole sentence, and only then a word boundary.
 */
export function clampDescription(text: string, max: number): string {
  const clean = collapse(text);
  if (clean.length <= max) return clean;
  const budget = max - 1; // room for the closing period
  const sentence = lastBreak(clean, SENTENCE_END, budget, true);
  const clause = Math.max(
    lastBreak(clean, STRONG_BREAK, budget, false),
    lastBreak(clean, SOFT_BREAK, budget, false),
  );

  let head: string;
  if (sentence >= budget * 0.6) head = clean.slice(0, sentence);
  else if (clause > sentence && clause >= budget * 0.4)
    head = trimDangling(clean.slice(0, clause));
  else if (sentence >= budget * 0.2) head = clean.slice(0, sentence);
  else head = clampAtWord(clean, budget);
  return /[.!?]$/.test(head) ? head : `${head}.`;
}

export type PageTitle = {
  /** The title text without the site name. */
  text: string;
  /** False when the " | AllMCPs" suffix would push it past the budget. */
  withSuffix: boolean;
};

/**
 * <title> for a page whose own title may run long. Keeps the site-name
 * suffix only when the whole thing stays within ~65 chars; past that the
 * suffix goes first, then the title is cut at a clause or word boundary.
 */
export function pageTitle(title: string, max = MAX_TITLE): PageTitle {
  const clean = title.replace(/\s+/g, ' ').trim();
  if (clean.length + SITE_SUFFIX.length <= max) {
    return { text: clean, withSuffix: true };
  }
  return { text: clampTitle(clean, max), withSuffix: false };
}

/** The full title string: what the document, OG and Twitter titles show. */
export function fullPageTitle({ text, withSuffix }: PageTitle): string {
  return withSuffix ? `${text}${SITE_SUFFIX}` : text;
}
