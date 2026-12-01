import type { OllamaChatMessage } from '../clients/ollamaClient.ts'
import { locateSection, paragraphsWithOffsets, type StorySectionSummary } from './storySections.ts'

// A chapter synopsis is built from a digest: the summaries the chapter already has, in story
// order, plus fresh summaries only for the text no summary covers.
export type DigestPiece =
  | { kind: 'summary'; summary: string; start: number; end: number }
  | { kind: 'text'; text: string; start: number; end: number }

// Cuts a paragraph that is longer than the limit on word boundaries where possible.
function splitLongRange(story: string, start: number, end: number, maxChars: number): Array<{ start: number; end: number }> {
  const parts: Array<{ start: number; end: number }> = []
  let cursor = start
  while (end - cursor > maxChars) {
    let cut = story.lastIndexOf(' ', cursor + maxChars)
    if (cut <= cursor) cut = cursor + maxChars
    parts.push({ start: cursor, end: cut })
    cursor = cut
    while (cursor < end && /\s/.test(story[cursor]!)) cursor++
  }
  if (cursor < end) parts.push({ start: cursor, end })
  return parts
}

export function planChapterDigest(
  story: string,
  summaries: StorySectionSummary[],
  maxChunkChars: number,
): DigestPiece[] {
  // Summaries that still find their text count, in story order; an overlapping one is skipped so
  // no text is described twice.
  const located = summaries
    .map(summary => ({ summary, range: summary.summary.trim() ? locateSection(story, summary) : null }))
    .filter((entry): entry is { summary: StorySectionSummary; range: NonNullable<typeof entry.range> } => Boolean(entry.range))
    .sort((left, right) => left.range.start - right.range.start)
  const kept: typeof located = []
  for (const entry of located) {
    const previous = kept[kept.length - 1]
    if (!previous || entry.range.start >= previous.range.end) kept.push(entry)
  }
  const covered = (start: number, end: number) => kept.some(entry => start < entry.range.end && end > entry.range.start)

  const pieces: DigestPiece[] = kept.map(entry => ({
    kind: 'summary',
    summary: entry.summary.summary.trim(),
    start: entry.range.start,
    end: entry.range.end,
  }))

  // Uncovered paragraphs form runs; each run is cut at paragraph boundaries into chunks that fit.
  const paragraphs = paragraphsWithOffsets(story)
  let run: Array<{ start: number; end: number }> = []
  const flush = () => {
    let first = 0
    while (first < run.length) {
      let last = first
      while (last + 1 < run.length && run[last + 1]!.end - run[first]!.start <= maxChunkChars) last++
      const start = run[first]!.start
      const end = run[last]!.end
      if (end - start > maxChunkChars) {
        for (const part of splitLongRange(story, start, end, maxChunkChars)) {
          pieces.push({ kind: 'text', text: story.slice(part.start, part.end), ...part })
        }
      } else {
        pieces.push({ kind: 'text', text: story.slice(start, end), start, end })
      }
      first = last + 1
    }
    run = []
  }
  for (const paragraph of paragraphs) {
    if (covered(paragraph.start, paragraph.end)) flush()
    else run.push({ start: paragraph.start, end: paragraph.end })
  }
  flush()
  return pieces.sort((left, right) => left.start - right.start)
}

// Greedy batches of consecutive lines that each fit `maxChars` (joined by newlines).
export function groupLines(lines: string[], maxChars: number): string[][] {
  const groups: string[][] = []
  let group: string[] = []
  let size = 0
  for (const line of lines) {
    const addition = line.length + (group.length ? 1 : 0)
    if (group.length && size + addition > maxChars) {
      groups.push(group)
      group = []
      size = 0
    }
    group.push(line)
    size += line.length + (group.length > 1 ? 1 : 0)
  }
  if (group.length) groups.push(group)
  return groups
}

export const chapterSynopsisSystem = [
  'You write a chapter synopsis for a story memory log. The user message has two parts:',
  'REFERENCE: facts about the characters and places, and who is narrating, given only so you can name them correctly. Never summarize or repeat the reference.',
  'CHAPTER SUMMARIES: ordered summaries of the chapter, which you condense into one synopsis.',
  'Write a concise synopsis in past tense naming the important characters, events, and changes. Use the names in the reference, and never write "the narrator" when the reference says who is narrating. Return only the synopsis.',
].join('\n')

export const chapterDigestMergeSystem = 'Condense these ordered summaries of consecutive parts of one story chapter into one or two sentences, keeping the important characters, events, and changes in order. Use names exactly as given, and never write "the narrator" when a name is given. Return only the summary.'

export function makeSynopsisMessages(digestLines: string[], referenceLines: string[]): OllamaChatMessage[] {
  const reference = referenceLines.map(line => line.trim()).filter(Boolean)
  const user = [
    reference.length ? `REFERENCE (people and places; context only, do not summarize):\n${reference.join('\n')}` : '',
    `CHAPTER SUMMARIES (in order):\n${digestLines.join('\n')}`,
    'Write the chapter synopsis.',
  ].filter(Boolean).join('\n\n')
  return [{ role: 'system', content: chapterSynopsisSystem }, { role: 'user', content: user }]
}
