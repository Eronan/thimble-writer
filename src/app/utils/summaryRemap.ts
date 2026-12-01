import { locateSection, paragraphsWithOffsets, type StorySectionSummary } from './storySections.ts'

// How much of a section's old text must survive (and how little new text may have crept in) for
// it to count as "the same section, lightly edited" and be reattached without a new summary.
export const REMAP_CONFIDENT_SCORE = 0.9
// Below this there is no credible match: the section was rewritten away or deleted.
export const REMAP_MIN_SCORE = 0.5
const MAX_CANDIDATES_PER_SUMMARY = 8

export type RemapStatus = 'confident' | 'changed' | 'lost'

export type RemapProposal = {
  // The summary this proposal is about.
  id: string
  status: RemapStatus
  // 0..1: how closely the matched story text agrees with the section's old text.
  score: number
  // Where the section now sits in the story, and its text there. Empty/-1 when lost.
  start: number
  end: number
  oldSource: string
  newSource: string
}

// Punctuation and case do not change what a section says, so they are ignored when comparing.
function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .match(/[\p{L}\p{N}']+/gu) ?? []
}

// Overlapping word triples are specific enough that a shared phrase means shared text, yet a
// one-word edit only disturbs three of them. Paragraphs of three words or fewer (a line of
// dialogue) use their whole text as one unit instead.
function shingles(text: string): string[] {
  const list = words(text)
  if (!list.length) return []
  if (list.length <= 3) return [list.join(' ')]
  const out: string[] = []
  for (let index = 0; index + 2 < list.length; index++) {
    out.push(`${list[index]} ${list[index + 1]} ${list[index + 2]}`)
  }
  return out
}

type Candidate = { summaryId: string; score: number; first: number; last: number; start: number; end: number }

// What a summary's old text is made of, computed once and reused for searching and for judging.
type SourceProfile = {
  words: string[]
  counts: Map<string, number>
  total: number
  paragraphShingles: string[][]
}

function profileOf(summary: StorySectionSummary): SourceProfile {
  const counts = new Map<string, number>()
  let total = 0
  const paragraphShingles = paragraphsWithOffsets(summary.source).map(paragraph => shingles(paragraph.text))
  for (const list of paragraphShingles) {
    for (const piece of list) {
      counts.set(piece, (counts.get(piece) ?? 0) + 1)
      total++
    }
  }
  return { words: words(summary.source), counts, total, paragraphShingles }
}

// Slides a window of consecutive paragraphs over the story and scores each against the old text.
// Comparing text rather than paragraph-by-paragraph means a paragraph that was split, merged,
// lightly rewritten, or had a paragraph inserted or removed beside it still finds its section.
function findCandidates(
  summaryId: string,
  profile: SourceProfile,
  paragraphs: Array<{ start: number; end: number }>,
  paragraphShingles: string[][],
): Candidate[] {
  if (!profile.total) return []

  // A window may only start and end on paragraphs that actually share text with the old section,
  // so it cannot be padded out with unrelated neighbours on either side.
  const shares = paragraphShingles.map(list => list.some(piece => profile.counts.has(piece)))
  const maxLength = Math.max(4, profile.paragraphShingles.length * 2 + 2)
  const found: Candidate[] = []

  for (let first = 0; first < paragraphs.length; first++) {
    if (!shares[first]) continue
    const inWindow = new Map<string, number>()
    let overlap = 0
    let total = 0
    for (let last = first; last < paragraphs.length && last < first + maxLength; last++) {
      for (const piece of paragraphShingles[last]!) {
        const used = inWindow.get(piece) ?? 0
        if (used < (profile.counts.get(piece) ?? 0)) overlap++
        inWindow.set(piece, used + 1)
        total++
      }
      if (!shares[last] || !total) continue
      const kept = overlap / profile.total
      const precision = overlap / total
      const score = kept && precision ? (2 * kept * precision) / (kept + precision) : 0
      if (score >= REMAP_MIN_SCORE) {
        found.push({
          summaryId,
          score,
          first,
          last,
          start: paragraphs[first]!.start,
          end: paragraphs[last]!.end,
        })
      }
    }
  }
  // Best first; between equal scores the tighter, earlier window wins.
  return found
    .sort((left, right) => right.score - left.score || (left.end - left.start) - (right.end - right.start) || left.start - right.start)
    .slice(0, MAX_CANDIDATES_PER_SUMMARY)
}

// 1 - (word edits / longer length): a one-word change in a short passage stays near 1, where a
// phrase-overlap score would drop sharply. Returns null when the passages are too long to compare.
function wordSimilarity(left: string[], right: string[]): number | null {
  if (!left.length && !right.length) return 1
  if (!left.length || !right.length) return 0
  if (left.length * right.length > 4_000_000) return null
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let row = 1; row <= left.length; row++) {
    const current = [row]
    for (let column = 1; column <= right.length; column++) {
      current[column] = Math.min(
        previous[column]! + 1,
        current[column - 1]! + 1,
        previous[column - 1]! + (left[row - 1] === right[column - 1] ? 0 : 1),
      )
    }
    previous = current
  }
  return 1 - previous[right.length]! / Math.max(left.length, right.length)
}

// A paragraph that was added or dropped is a change to what the section says, however small, so
// a match is only "confident" when every old paragraph is still there and nothing new sits inside.
function hasStructuralChange(profile: SourceProfile, candidate: Candidate, paragraphShingles: string[][]): boolean {
  const present = new Set<string>()
  for (let index = candidate.first; index <= candidate.last; index++) {
    const list = paragraphShingles[index]!
    for (const piece of list) present.add(piece)
    if (index > candidate.first && index < candidate.last && !list.some(piece => profile.counts.has(piece))) {
      return true
    }
  }
  return profile.paragraphShingles.some(list =>
    list.length > 0 && list.filter(piece => present.has(piece)).length / list.length < 0.4,
  )
}

const overlaps = (left: { start: number; end: number }, right: { start: number; end: number }) =>
  left.start < right.end && right.start < left.end

// Plans where every summary that no longer matches the story verbatim now belongs. Summaries that
// still match exactly are left alone and their text is off limits, so a section can never claim
// another section's story. Nothing here changes the story or any summary.
export function planSummaryRemap(story: string, summaries: StorySectionSummary[]): RemapProposal[] {
  const located = summaries.map(summary => ({ summary, location: locateSection(story, summary) }))
  // An anchor-located ("Story edited") section is rematched too, so its source can be refreshed.
  const stale = located.filter(entry => !entry.location || entry.location.stale).map(entry => entry.summary)
  if (!stale.length) return []
  const reserved = located
    .filter(entry => entry.location && !entry.location.stale)
    .map(entry => ({ start: entry.location!.start, end: entry.location!.end }))

  const paragraphs = paragraphsWithOffsets(story)
  const paragraphShingles = paragraphs.map(paragraph => shingles(paragraph.text))
  const profiles = new Map(stale.map(summary => [summary.id, profileOf(summary)] as const))
  const candidates = stale.flatMap(summary => findCandidates(summary.id, profiles.get(summary.id)!, paragraphs, paragraphShingles))

  // Strongest matches claim their place first; a summary whose best place is taken tries its next.
  const assigned = new Map<string, Candidate>()
  const taken: Array<{ start: number; end: number }> = [...reserved]
  for (const candidate of [...candidates].sort((left, right) => right.score - left.score
    || (left.end - left.start) - (right.end - right.start) || left.start - right.start)) {
    if (assigned.has(candidate.summaryId)) continue
    if (taken.some(range => overlaps(range, candidate))) continue
    assigned.set(candidate.summaryId, candidate)
    taken.push({ start: candidate.start, end: candidate.end })
  }

  return stale.map((summary): RemapProposal => {
    const lost = (score: number): RemapProposal => ({
      id: summary.id, status: 'lost', score, start: -1, end: -1, oldSource: summary.source, newSource: '',
    })
    const match = assigned.get(summary.id)
    if (!match) return lost(candidates.find(candidate => candidate.summaryId === summary.id)?.score ?? 0)

    const profile = profiles.get(summary.id)!
    const newSource = story.slice(match.start, match.end)
    // The reported score is the word-level similarity; phrase overlap only located the window.
    const score = wordSimilarity(profile.words, words(newSource)) ?? match.score
    if (score < REMAP_MIN_SCORE) return lost(score)
    const confident = score >= REMAP_CONFIDENT_SCORE && !hasStructuralChange(profile, match, paragraphShingles)
    return {
      id: summary.id,
      status: confident ? 'confident' : 'changed',
      score,
      start: match.start,
      end: match.end,
      oldSource: summary.source,
      newSource,
    }
  })
}

// Lightly edited sections only need their anchor refreshed, which costs nothing and keeps their
// paragraphs counted as summarized. Returns how many were reattached.
export function reattachConfidentSections(story: string, summaries: StorySectionSummary[]): number {
  let count = 0
  for (const proposal of planSummaryRemap(story, summaries)) {
    if (proposal.status !== 'confident') continue
    const summary = summaries.find(item => item.id === proposal.id)
    if (!summary) continue
    summary.source = proposal.newSource
    count++
  }
  return count
}
