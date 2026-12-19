// How the reading view looks. Kept per browser (not in the story draft): it is how you like to
// read, not part of the story.
export const READER_FONT_SCALES = [0.85, 1, 1.15, 1.3, 1.5] as const

export type ReaderMode = 'scroll' | 'book'
export type ReaderTheme = 'paper' | 'sepia' | 'night'
export type ReaderPaper = 'letter' | 'a4'
export type ReaderScope = 'all' | 'current'

export type ReadingPrefs = {
  mode: ReaderMode
  theme: ReaderTheme
  paper: ReaderPaper
  scope: ReaderScope
  // Index into READER_FONT_SCALES
  fontStep: number
}

export const defaultReadingPrefs: ReadingPrefs = { mode: 'scroll', theme: 'paper', paper: 'letter', scope: 'all', fontStep: 1 }

export function normalizeReadingPrefs(raw: unknown): ReadingPrefs {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value[key] as T) ? (value[key] as T) : fallback
  const step = typeof value.fontStep === 'number' && Number.isInteger(value.fontStep) ? value.fontStep : defaultReadingPrefs.fontStep
  return {
    mode: pick('mode', ['scroll', 'book'], defaultReadingPrefs.mode),
    theme: pick('theme', ['paper', 'sepia', 'night'], defaultReadingPrefs.theme),
    paper: pick('paper', ['letter', 'a4'], defaultReadingPrefs.paper),
    scope: pick('scope', ['all', 'current'], defaultReadingPrefs.scope),
    fontStep: Math.min(Math.max(step, 0), READER_FONT_SCALES.length - 1),
  }
}
