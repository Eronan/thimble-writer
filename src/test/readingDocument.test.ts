import assert from 'node:assert/strict'
import test from 'node:test'
import { buildReadingDocument, READING_WORDS_PER_MINUTE } from '../app/utils/readingDocument.ts'
import { bookMetrics, chapterAtScroll, clampView, pageLabel, scrollLeftForView, viewAfterReflow, viewOfOffset } from '../app/utils/bookPaging.ts'
import { defaultReadingPrefs, normalizeReadingPrefs, READER_FONT_SCALES } from '../app/utils/readingPrefs.ts'

const chapter = (id: string, title: string, story: string) => ({ id, title, story })

test('every line is a paragraph, blank lines are only spacing, and the first of a scene is flagged', () => {
  const doc = buildReadingDocument({ title: '', author: '', chapters: [chapter('a', 'One', 'First line.\n\n\nSecond line.\nThird line.')] })
  assert.deepEqual(doc.chapters[0]!.blocks, [
    { kind: 'paragraph', text: 'First line.', first: true },
    { kind: 'paragraph', text: 'Second line.', first: false },
    { kind: 'paragraph', text: 'Third line.', first: false },
  ])
})

test('scene breaks in any common form become one break, never leading, trailing or doubled', () => {
  const story = ['***', 'Opening.', '* * *', '---', 'Next scene.', '#', 'Another.', '⁂', '___'].join('\n')
  const blocks = buildReadingDocument({ title: '', author: '', chapters: [chapter('a', 'One', story)] }).chapters[0]!.blocks
  assert.deepEqual(blocks.map(block => (block.kind === 'break' ? '~' : block.text)), ['Opening.', '~', 'Next scene.', '~', 'Another.'])
  // the paragraph after a break is a scene opener again
  assert.equal(blocks[2]!.kind === 'paragraph' && blocks[2]!.first, true)
  assert.equal(blocks[4]!.kind === 'paragraph' && blocks[4]!.first, true)
})

test('prose that merely contains dashes or asterisks is not a scene break', () => {
  const blocks = buildReadingDocument({ title: '', author: '', chapters: [chapter('a', 'One', '- not a break\n*emphasis* line\n-- ok --')] }).chapters[0]!.blocks
  assert.equal(blocks.filter(block => block.kind === 'break').length, 0)
  assert.equal(blocks.length, 3)
})

test('chapters with no text are left out and the rest are numbered in order', () => {
  const doc = buildReadingDocument({ title: ' My Book ', author: ' Me ', chapters: [
    chapter('a', 'Arrival', 'Text.'), chapter('b', 'Empty', '  \n \n'), chapter('c', 'Departure', 'More text here.'),
  ] })
  assert.deepEqual(doc.chapters.map(c => [c.id, c.number]), [['a', 1], ['c', 2]])
  assert.equal(doc.title, 'My Book'); assert.equal(doc.author, 'Me')
})

test('the kicker says "Chapter N" unless the title already carries its own label', () => {
  const doc = buildReadingDocument({ title: '', author: '', chapters: [
    chapter('a', 'The Arrival', 'x y.'), chapter('b', 'Chapter 2: The Storm', 'x y.'), chapter('c', 'Prologue', 'x y.'), chapter('d', '', 'x y.'),
  ] })
  assert.deepEqual(doc.chapters.map(c => [c.kicker, c.title]), [
    ['Chapter 1', 'The Arrival'], ['', 'Chapter 2: The Storm'], ['', 'Prologue'], ['', 'Chapter 4'],
  ])
})

test('one chapter can be read on its own, numbered from one', () => {
  const doc = buildReadingDocument({ title: '', author: '', onlyChapterId: 'b', chapters: [chapter('a', 'A', 'One.'), chapter('b', 'B', 'Two words.')] })
  assert.deepEqual(doc.chapters.map(c => c.id), ['b']); assert.equal(doc.words, 2)
  assert.equal(buildReadingDocument({ title: '', author: '', onlyChapterId: 'missing', chapters: [chapter('a', 'A', 'One.')] }).chapters.length, 0)
})

test('word count and reading time', () => {
  const words = Array.from({ length: READING_WORDS_PER_MINUTE * 2 + 1 }, () => 'word').join(' ')
  const doc = buildReadingDocument({ title: '', author: '', chapters: [chapter('a', 'A', words)] })
  assert.equal(doc.words, READING_WORDS_PER_MINUTE * 2 + 1); assert.equal(doc.minutes, 3)
  assert.equal(buildReadingDocument({ title: '', author: '', chapters: [chapter('a', 'A', 'Hi.')] }).minutes, 1)
  assert.equal(buildReadingDocument({ title: '', author: '', chapters: [] }).minutes, 0)
})

test('book metrics: one column, a spread, and a half-filled last view', () => {
  // one column: window 500, gap 40; 3 pages fill 3*500 + 2*40
  assert.deepEqual(bookMetrics({ viewportWidth: 500, scrollWidth: 1580, gap: 40, columns: 1 }), { step: 540, views: 3, pages: 3, columns: 1 })
  // a spread: window 1000 holds two 480px pages; 5 pages = 5*480 + 4*40
  assert.deepEqual(bookMetrics({ viewportWidth: 1000, scrollWidth: 2560, gap: 40, columns: 2 }), { step: 1040, views: 3, pages: 5, columns: 2 })
  // text shorter than the window is still one view
  assert.deepEqual(bookMetrics({ viewportWidth: 1000, scrollWidth: 0, gap: 40, columns: 2 }), { step: 1040, views: 1, pages: 2, columns: 2 })
  assert.equal(bookMetrics({ viewportWidth: 0, scrollWidth: 0, gap: 0, columns: 0 }).views, 1)
})

test('page turns are clamped and map to exact scroll positions', () => {
  assert.equal(clampView(-3, 5), 0); assert.equal(clampView(9, 5), 4); assert.equal(clampView(2.4, 5), 2); assert.equal(clampView(Number.NaN, 5), 0)
  assert.equal(scrollLeftForView(3, 1040), 3120)
})

test('an element on a page boundary belongs to that page', () => {
  assert.equal(viewOfOffset(0, 540), 0); assert.equal(viewOfOffset(539, 540), 1)
  assert.equal(viewOfOffset(540, 540), 1); assert.equal(viewOfOffset(1079, 540), 2); assert.equal(viewOfOffset(-5, 540), 0)
})

test('reflowing keeps roughly the same place in the text', () => {
  assert.equal(viewAfterReflow(0, 10, 20), 0); assert.equal(viewAfterReflow(9, 10, 20), 19)
  assert.equal(viewAfterReflow(5, 11, 21), 10); assert.equal(viewAfterReflow(3, 1, 8), 0); assert.equal(viewAfterReflow(3, 8, 1), 0)
})

test('page labels for single pages, spreads and a lone last page', () => {
  const spread = { step: 1, views: 3, pages: 5, columns: 2 }
  assert.equal(pageLabel(0, spread), 'Pages 1–2 of 5'); assert.equal(pageLabel(1, spread), 'Pages 3–4 of 5'); assert.equal(pageLabel(2, spread), 'Page 5 of 5')
  assert.equal(pageLabel(2, { step: 1, views: 3, pages: 3, columns: 1 }), 'Page 3 of 3')
})

test('reading preferences fall back to defaults for anything unusable', () => {
  assert.deepEqual(normalizeReadingPrefs(undefined), defaultReadingPrefs)
  assert.deepEqual(normalizeReadingPrefs('junk'), defaultReadingPrefs)
  assert.deepEqual(normalizeReadingPrefs({ mode: 'book', theme: 'night', paper: 'a4', scope: 'current', fontStep: 3 }), { mode: 'book', theme: 'night', paper: 'a4', scope: 'current', fontStep: 3 })
  assert.deepEqual(normalizeReadingPrefs({ mode: 'x', theme: 5, paper: null, scope: {}, fontStep: 1.5 }), defaultReadingPrefs)
  assert.equal(normalizeReadingPrefs({ fontStep: 99 }).fontStep, READER_FONT_SCALES.length - 1)
  assert.equal(normalizeReadingPrefs({ fontStep: -4 }).fontStep, 0)
})

test('scroll mode: the current chapter is the last one that has reached the reading line', () => {
  assert.equal(chapterAtScroll([300, 1500, 2700], 80), 0)
  assert.equal(chapterAtScroll([-1400, 100, 1300], 80), 0)
  assert.equal(chapterAtScroll([-1400, 60, 1300], 80), 1)
  assert.equal(chapterAtScroll([-2800, -1500, -200], 80), 2)
  assert.equal(chapterAtScroll([], 80), 0)
})

test('a spread with a gutter still turns pages by exactly one window plus the gap', () => {
  // 1000px window, 80px gutter: each page is 460px wide.
  const metrics = bookMetrics({ viewportWidth: 1000, scrollWidth: 4 * 460 + 3 * 80, gap: 80, columns: 2 })
  assert.deepEqual(metrics, { step: 1080, views: 2, pages: 4, columns: 2 })
  // The third page (first of the second spread) begins at 2 * (460 + 80), which is one step.
  assert.equal(scrollLeftForView(1, metrics.step), 2 * (460 + 80))
  assert.equal(bookMetrics({ viewportWidth: 1000, scrollWidth: 5 * 460 + 4 * 80, gap: 80, columns: 2 }).views, 3)
})
