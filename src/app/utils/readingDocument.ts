import { countWords } from './storyDiff.ts'
import { paragraphsWithOffsets } from './storySections.ts'

export type ReadingBlock =
  | { kind: 'paragraph'; text: string; // The first paragraph of a chapter or scene is not indented, as in printed books.
      first: boolean }
  | { kind: 'break' }

export type ReadingChapter = {
  id: string
  number: number
  // "Chapter 3" when the chapter's own title does not already say so; empty otherwise.
  kicker: string
  title: string
  blocks: ReadingBlock[]
  words: number
}

export type ReadingDocument = {
  title: string
  author: string
  chapters: ReadingChapter[]
  words: number
  // At a typical silent-reading pace; never less than one minute for a non-empty story.
  minutes: number
}

export type ReadingChapterInput = { id: string; title: string; story: string }

export const READING_WORDS_PER_MINUTE = 230

// A line that is only a row of dividers is a scene break, however the writer typed it.
const SCENE_BREAK = /^(?:[*_~#•⁂\-–—=]\s*){1,}$/

// A title that already begins with its own label ("Chapter 2: ...", "Prologue") needs no kicker.
const LABELLED_TITLE = /^\s*(?:chapter|part|book|act|section|prologue|epilogue|interlude|intermission)\b/i

// Turns chapters into what a reader sees. The editor's own rule decides paragraphs (every line
// break starts one; blank lines are spacing), consecutive or stray scene breaks are tidied, and
// chapters with nothing in them are left out. `onlyChapterId` limits it to one chapter.
export function buildReadingDocument(input: {
  title: string
  author: string
  chapters: ReadingChapterInput[]
  onlyChapterId?: string | null
}): ReadingDocument {
  const chapters: ReadingChapter[] = []
  let words = 0
  const included = input.onlyChapterId
    ? input.chapters.filter(chapter => chapter.id === input.onlyChapterId)
    : input.chapters

  for (const chapter of included) {
    const blocks: ReadingBlock[] = []
    for (const paragraph of paragraphsWithOffsets(chapter.story)) {
      const text = paragraph.text.trim()
      if (SCENE_BREAK.test(text)) {
        // never lead with a break, never stack two
        if (blocks.length && blocks[blocks.length - 1]!.kind !== 'break') blocks.push({ kind: 'break' })
        continue
      }
      const previous = blocks[blocks.length - 1]
      blocks.push({ kind: 'paragraph', text, first: !previous || previous.kind === 'break' })
    }
    while (blocks.length && blocks[blocks.length - 1]!.kind === 'break') blocks.pop()
    if (!blocks.length) continue

    const chapterWords = blocks.reduce((total, block) => total + (block.kind === 'paragraph' ? countWords(block.text) : 0), 0)
    words += chapterWords
    const number = chapters.length + 1
    const title = chapter.title.trim()
    chapters.push({
      id: chapter.id,
      number,
      kicker: !title || LABELLED_TITLE.test(title) ? '' : `Chapter ${number}`,
      title: title || `Chapter ${number}`,
      blocks,
      words: chapterWords,
    })
  }

  return {
    title: input.title.trim(),
    author: input.author.trim(),
    chapters,
    words,
    minutes: words ? Math.max(1, Math.ceil(words / READING_WORDS_PER_MINUTE)) : 0,
  }
}
