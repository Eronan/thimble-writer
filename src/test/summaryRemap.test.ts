import assert from 'node:assert/strict'
import test from 'node:test'
import { planSummaryRemap, REMAP_CONFIDENT_SCORE } from '../app/utils/summaryRemap.ts'
import { locateSection, type StorySectionSummary } from '../app/utils/storySections.ts'

// Each paragraph is 60 pseudo-random words from a 600-word vocabulary seeded by its index, so
// different paragraphs share no phrases (like real prose) and edits have a known size.
function makeParagraph(seed: number): string {
  let state = seed * 2654435761 % 2147483647 || 1
  const out: string[] = [`scene${seed}`]
  for (let index = 0; index < 60; index++) {
    state = (state * 48271) % 2147483647
    out.push(`lore${state % 600}`)
  }
  return out.join(' ')
}
const original = Array.from({ length: 8 }, (_, index) => makeParagraph(index + 1))
const story = (paragraphs: string[]) => paragraphs.join('\n')
const section = (id: string, paragraphs: string[]): StorySectionSummary => ({ id, source: paragraphs.join('\n'), summary: `Summary ${id}` })
// Replace the n-th word of a paragraph, a one-word edit
const changeWord = (text: string, position: number, replacement = 'changed') =>
  text.split(' ').map((word, index) => (index === position ? replacement : word)).join(' ')

test('sections that still match the story exactly produce no proposals', () => {
  const summaries = [section('a', original.slice(0, 2)), section('b', original.slice(2, 4))]
  assert.deepEqual(planSummaryRemap(story(original), summaries), [])
})

test('a small edit is matched confidently and the new text is what is attached', () => {
  const edited = [...original]
  edited[1] = changeWord(edited[1]!, 20, 'winding')
  const [proposal] = planSummaryRemap(story(edited), [section('a', original.slice(0, 3))])
  assert.equal(proposal?.status, 'confident')
  assert.ok(proposal!.score >= REMAP_CONFIDENT_SCORE)
  assert.equal(proposal?.newSource, edited.slice(0, 3).join('\n'))
  assert.equal(proposal?.oldSource, original.slice(0, 3).join('\n'))
})

test('a single-paragraph section that was edited is found (it used to become "Source unavailable")', () => {
  const summary = section('one', [original[3]!])
  const edited = [...original]
  edited[3] = changeWord(edited[3]!, 1, 'crept')
  assert.equal(locateSection(story(edited), summary), null)
  const [proposal] = planSummaryRemap(story(edited), [summary])
  assert.equal(proposal?.status, 'confident')
  assert.equal(proposal?.newSource, edited[3])
})

test('edits at the very start or end of a section are found, where the old anchors failed', () => {
  const summary = section('edge', original.slice(2, 5))
  const edited = [...original]
  edited[2] = changeWord(edited[2]!, 1, 'ran')
  edited[4] = `${edited[4]!} at dusk`
  assert.equal(locateSection(story(edited), summary), null)
  const [proposal] = planSummaryRemap(story(edited), [summary])
  assert.equal(proposal?.status, 'confident')
  assert.equal(proposal?.newSource, edited.slice(2, 5).join('\n'))
})

test('punctuation-only and capitalisation changes do not count as changes', () => {
  const edited = [...original]
  edited[0] = edited[0]!.toUpperCase()
  const [proposal] = planSummaryRemap(story(edited), [section('a', original.slice(0, 2))])
  assert.equal(proposal?.status, 'confident')
  assert.equal(proposal?.score, 1)
})

test('a paragraph split in two still belongs to its section', () => {
  const edited = [...original]
  const middle = edited[1]!.indexOf(' ', 150)
  edited.splice(1, 1, edited[1]!.slice(0, middle).trim(), edited[1]!.slice(middle).trim())
  const [proposal] = planSummaryRemap(story(edited), [section('a', original.slice(0, 3))])
  assert.equal(proposal?.status, 'confident')
  assert.equal(proposal?.newSource, edited.slice(0, 4).join('\n'))
})

test('an inserted paragraph makes the match "changed", since the summary does not cover it', () => {
  const edited = [...original.slice(0, 2), 'Suddenly a stranger stepped out of the shadows and demanded the key to the vault from everyone.', ...original.slice(2)]
  const [proposal] = planSummaryRemap(story(edited), [section('a', original.slice(0, 4))])
  assert.equal(proposal?.status, 'changed')
  // The text is still ~93% the same, but a paragraph the summary never saw is a change regardless.
  assert.ok(proposal!.score >= 0.5 && proposal!.score < 1)
  assert.ok(proposal!.newSource.includes('stranger stepped out'))
})

test('a removed paragraph is a "changed" match, not a lost one', () => {
  const edited = [original[0]!, original[2]!, original[3]!, ...original.slice(4)]
  const [proposal] = planSummaryRemap(story(edited), [section('a', original.slice(0, 4))])
  assert.equal(proposal?.status, 'changed')
  assert.equal(proposal?.newSource, [original[0], original[2], original[3]].join('\n'))
})

test('a section rewritten beyond recognition, or deleted, is reported as lost', () => {
  const rewritten = [...original.slice(0, 2), 'A completely different scene unfolds here with new people, new places and a very different mood altogether.', ...original.slice(4)]
  const [lost] = planSummaryRemap(story(rewritten), [section('a', original.slice(2, 4))])
  assert.equal(lost?.status, 'lost')
  assert.equal(lost?.start, -1)
  assert.equal(lost?.newSource, '')
  const [gone] = planSummaryRemap('Nothing alike at all.', [section('a', original.slice(0, 2))])
  assert.equal(gone?.status, 'lost')
})

test('a section moved elsewhere in the story is found where it is now', () => {
  const edited = [...original.slice(4), ...original.slice(0, 4)]
  const summary = section('a', original.slice(0, 2))
  // Exact text moved intact still locates exactly, so it needs no remap at all
  assert.deepEqual(planSummaryRemap(story(edited), [summary]), [])
  edited[4] = changeWord(edited[4]!, 1, 'strolled')
  const [proposal] = planSummaryRemap(story(edited), [summary])
  assert.equal(proposal?.status, 'confident')
  assert.equal(proposal?.newSource, edited.slice(4, 6).join('\n'))
})

test('neighbouring sections each keep their own text, and exact sections are never claimed', () => {
  const edited = [...original]
  edited[1] = changeWord(edited[1]!, 10, 'tunnel')
  edited[3] = changeWord(edited[3]!, 10, 'corridor')
  const summaries = [
    section('first', original.slice(0, 2)),
    section('second', original.slice(2, 4)),
    section('exact', original.slice(4, 6)),
  ]
  const proposals = planSummaryRemap(story(edited), summaries)
  assert.deepEqual(proposals.map(proposal => proposal.id), ['first', 'second'])
  assert.equal(proposals[0]?.newSource, edited.slice(0, 2).join('\n'))
  assert.equal(proposals[1]?.newSource, edited.slice(2, 4).join('\n'))
  assert.ok(proposals[0]!.end <= proposals[1]!.start)
  const exact = locateSection(story(edited), summaries[2]!)!
  assert.ok(proposals.every(proposal => proposal.end <= exact.start))
})

test('two summaries cannot claim the same text; the weaker one loses it', () => {
  const edited = [...original]
  edited[1] = changeWord(edited[1]!, 10, 'tunnel')
  const summaries = [section('wide', original.slice(0, 2)), section('copy', original.slice(0, 2))]
  const proposals = planSummaryRemap(story(edited), summaries)
  assert.equal(proposals.filter(proposal => proposal.status !== 'lost').length, 1)
  assert.equal(proposals.filter(proposal => proposal.status === 'lost').length, 1)
})

test('blank sources are skipped as lost', () => {
  const [proposal] = planSummaryRemap(story(original), [{ id: 'x', source: '   ', summary: 'S' }])
  assert.equal(proposal?.status, 'lost')
})

test('a long story with many edited sections is matched quickly', () => {
  const big = Array.from({ length: 600 }, (_, index) => `Paragraph ${index} ${'alpha beta gamma delta '.repeat(6)}unique${index}x unique${index}y unique${index}z`)
  const sections = Array.from({ length: 40 }, (_, index) => section(`s${index}`, big.slice(index * 4, index * 4 + 4)))
  const edited = big.map((text, index) => (index % 7 === 0 ? `${text} extra` : text))
  const started = Date.now()
  const proposals = planSummaryRemap(story(edited), sections)
  assert.ok(Date.now() - started < 3000, `took ${Date.now() - started}ms`)
  assert.ok(proposals.length > 0)
  assert.ok(proposals.every(proposal => proposal.status === 'confident'))
})

test('a one-word edit in a very short section is still a confident match, not a reason to re-summarize', () => {
  const short = 'She opened the heavy door and stepped out into the rain.'
  const summary = section('s', [short])
  const edited = [...original.slice(0, 3), short.replace('heavy', 'oak'), ...original.slice(4)]
  const [proposal] = planSummaryRemap(story(edited), [summary])
  assert.equal(proposal?.status, 'confident')
  assert.ok(proposal!.score > 0.9, `score ${proposal!.score}`)
})

test('the reported score is a word-level similarity a writer can read as a percentage', () => {
  const edited = [...original]
  edited[1] = changeWord(edited[1]!, 5)
  const [proposal] = planSummaryRemap(story(edited), [section('a', original.slice(0, 2))])
  // one word of ~122 changed
  assert.ok(proposal!.score > 0.98 && proposal!.score < 1, `score ${proposal!.score}`)
})
