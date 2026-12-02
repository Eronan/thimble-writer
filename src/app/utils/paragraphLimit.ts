// How many paragraphs "Write next" produces. 0 means automatic: the model writes until it stops
// or reaches Max tokens, which is how generation has always worked.
export const MAX_PARAGRAPHS_TO_WRITE = 6

export function normalizeParagraphCount(value: unknown): number {
  const count = typeof value === 'number' ? Math.floor(value) : Number.NaN
  if (!Number.isFinite(count) || count < 1) return 0
  return Math.min(count, MAX_PARAGRAPHS_TO_WRITE)
}

// The editor's own rule: a line break starts a paragraph, and blank lines are just spacing.
const paragraphSpans = (text: string) =>
  [...text.matchAll(/\S[^\r\n]*/g)].map(match => ({ start: match.index!, end: match.index! + match[0].length }))

export function countParagraphs(text: string): number {
  return paragraphSpans(text).length
}

export type ParagraphLimit = {
  text: string
  // True once the last wanted paragraph is complete, so generation can stop.
  reached: boolean
}

// Checked on the text generated so far as it streams in. The last paragraph only counts as
// finished once a line break follows it (or the next paragraph has begun); a paragraph still
// being written is never cut short. Whatever the model wrote past the limit is discarded, and the
// text ends with a single line break so the next "Write next" starts a fresh paragraph.
export function limitParagraphs(text: string, limit: number): ParagraphLimit {
  const wanted = normalizeParagraphCount(limit)
  if (!wanted) return { text, reached: false }
  const spans = paragraphSpans(text)
  if (spans.length < wanted) return { text, reached: false }
  const last = spans[wanted - 1]!
  const followedByBreak = /[\r\n]/.test(text.slice(last.end, spans[wanted]?.start ?? text.length))
  if (spans.length === wanted && !followedByBreak) return { text, reached: false }
  return { text: `${text.slice(0, last.end)}\n`, reached: true }
}
