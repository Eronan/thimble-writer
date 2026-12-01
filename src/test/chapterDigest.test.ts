import assert from 'node:assert/strict'
import test from 'node:test'
import { chapterSynopsisSystem, groupLines, makeSynopsisMessages, planChapterDigest } from '../app/utils/chapterDigest.ts'
import { reattachConfidentSections } from '../app/utils/summaryRemap.ts'

const P = (n: number, words = 12) => Array.from({ length: words }, (_, i) => `w${n}x${i}`).join(' ')
const paragraphs = Array.from({ length: 8 }, (_, i) => P(i + 1))
const story = paragraphs.join('\n')
const section = (id: string, from: number, to: number, summary = `Summary ${id}`) =>
  ({ id, source: paragraphs.slice(from, to).join('\n'), summary })

test('summaries and uncovered text interleave in story order', () => {
  const pieces = planChapterDigest(story, [section('a', 1, 3), section('b', 5, 7)], 10_000)
  assert.deepEqual(pieces.map(piece => piece.kind), ['text', 'summary', 'text', 'summary', 'text'])
  assert.equal(pieces[0]!.kind === 'text' && pieces[0]!.text, paragraphs[0])
  assert.equal(pieces[2]!.kind === 'text' && pieces[2]!.text, paragraphs.slice(3, 5).join('\n'))
  assert.equal(pieces[4]!.kind === 'text' && pieces[4]!.text, paragraphs[7])
  assert.ok(pieces.every((piece, index) => index === 0 || piece.start >= pieces[index - 1]!.end))
})

test('a fully summarized chapter needs no fresh summaries', () => {
  const pieces = planChapterDigest(story, [section('a', 0, 4), section('b', 4, 8)], 10_000)
  assert.deepEqual(pieces.map(piece => piece.kind), ['summary', 'summary'])
})

test('with no summaries the whole chapter is uncovered and cut at paragraph boundaries', () => {
  const max = P(1).length * 2 + 3
  const pieces = planChapterDigest(story, [], max)
  assert.ok(pieces.length >= 4)
  for (const piece of pieces) {
    assert.equal(piece.kind, 'text')
    if (piece.kind === 'text') {
      assert.ok(piece.text.length <= max)
      assert.equal(story.slice(piece.start, piece.end), piece.text)
      // cut only between paragraphs: every piece is whole paragraphs
      assert.ok(piece.text.split('\n').every(line => paragraphs.includes(line)))
    }
  }
  assert.equal(pieces.map(piece => piece.kind === 'text' ? piece.text : '').join('\n'), story)
})

test('a single paragraph longer than the limit is split, never dropped', () => {
  const long = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ')
  const pieces = planChapterDigest(`Short.\n${long}`, [], 300)
  const text = pieces.map(piece => (piece.kind === 'text' ? piece.text : '')).join(' ')
  assert.ok(pieces.length >= 4)
  assert.ok(pieces.every(piece => piece.kind === 'text' && piece.text.length <= 300))
  for (let i = 0; i < 200; i++) assert.ok(text.includes(`word${i} `) || text.endsWith(`word${i}`))
})

test('stale summaries still found by their anchors are used; unavailable ones are not', () => {
  const edited = [...paragraphs]
  edited[2] = `${edited[2]} extra`
  const editedStory = edited.join('\n')
  const stale = section('stale', 1, 4)
  const gone = { id: 'gone', source: 'Text that no longer exists anywhere in the chapter.', summary: 'Gone' }
  const pieces = planChapterDigest(editedStory, [stale, gone], 10_000)
  assert.deepEqual(pieces.map(piece => piece.kind), ['text', 'summary', 'text'])
  assert.ok(pieces.every(piece => piece.kind !== 'summary' || piece.summary !== 'Gone'))
})

test('overlapping summaries are not both used, and blank summaries are ignored', () => {
  const pieces = planChapterDigest(story, [section('a', 0, 4), section('overlap', 2, 6), section('blank', 6, 8, '   ')], 10_000)
  assert.deepEqual(pieces.map(piece => piece.kind === 'summary' ? piece.summary : 'text'), ['Summary a', 'text'])
})

test('lines are grouped into batches that fit', () => {
  const lines = ['aaaa', 'bbbb', 'cccc', 'dddd', 'eeee']
  assert.deepEqual(groupLines(lines, 9), [['aaaa', 'bbbb'], ['cccc', 'dddd'], ['eeee']])
  assert.deepEqual(groupLines(lines, 100), [lines])
  assert.deepEqual(groupLines([], 10), [])
  assert.deepEqual(groupLines(['toolonghere'], 3), [['toolonghere']])
})

test('the synopsis request keeps reference and summaries in separate blocks', () => {
  const [system, user] = makeSynopsisMessages(['- First thing.', '- Second thing.'], ['Narrator: told by Mara.', '- Character · Mara: Navigator.'])
  assert.equal(system?.content, chapterSynopsisSystem)
  const content = user?.content ?? ''
  const referenceAt = content.indexOf('REFERENCE')
  const summariesAt = content.indexOf('CHAPTER SUMMARIES')
  assert.ok(referenceAt >= 0 && summariesAt > referenceAt)
  assert.ok(content.slice(referenceAt, summariesAt).includes('Narrator: told by Mara.'))
  assert.ok(!content.slice(summariesAt).includes('Navigator'))
  assert.ok(!makeSynopsisMessages(['- x'], [])[1]!.content.includes('REFERENCE'))
})

test('reattaching confident sections refreshes their source and reports how many', () => {
  const edited = [...paragraphs]
  edited[1] = edited[1]!.replace('w2x3', 'changed')
  const summaries = [section('a', 0, 2), section('b', 4, 6)]
  const count = reattachConfidentSections(edited.join('\n'), summaries)
  assert.equal(count, 1)
  assert.equal(summaries[0]!.source, edited.slice(0, 2).join('\n'))
  assert.equal(summaries[1]!.source, paragraphs.slice(4, 6).join('\n'))
})
