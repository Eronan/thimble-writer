// Who is "I"? Summaries of first-person prose call the speaker "the narrator" unless something
// tells the model who that is. The app has no narrator setting, so it is worked out from the text
// (is it first person?) and from the characters the writer already defines (who is the narrator
// or protagonist?).

export const FIRST_PERSON_RATE = 0.02
export const FIRST_PERSON_MIN_WORDS = 80

const FIRST_PERSON_WORDS = new Set(['i', 'me', 'my', 'mine', 'myself', "i'm", "i've", "i'll", "i'd"])

// Quoted speech is other people's "I", so only the narration around it counts.
const withoutDialogue = (text: string) => text.replace(/"[^"\n]*"|“[^”\n]*”/g, ' ')

export function isFirstPerson(story: string): boolean {
  const words = withoutDialogue(story).replace(/[’]/g, "'").match(/[\p{L}\p{N}']+/gu) ?? []
  if (words.length < FIRST_PERSON_MIN_WORDS) return false
  const hits = words.filter(word => FIRST_PERSON_WORDS.has(word.toLowerCase())).length
  return hits / words.length >= FIRST_PERSON_RATE
}

// True when the narration (not the dialogue) of this passage uses "I", "me", "my" and so on.
// Unlike isFirstPerson this judges one paragraph, so it has no minimum length.
export function hasFirstPersonNarration(paragraph: string): boolean {
  const words = withoutDialogue(paragraph).replace(/[’]/g, "'").match(/[\p{L}\p{N}']+/gu) ?? []
  return words.some(word => FIRST_PERSON_WORDS.has(word.toLowerCase()))
}

type NarratorCandidate = { name: string; characterType?: string }

// A character typed as the narrator wins; otherwise the one and only protagonist. Two candidates
// at either level is ambiguous, so it is reported as unknown instead of guessed.
export function resolveNarrator(characters: NarratorCandidate[]): string | null {
  const named = characters.filter(character => character.name.trim())
  const typed = (pattern: RegExp) => named.filter(character => pattern.test(character.characterType ?? ''))
  const explicit = typed(/\b(narrator|pov|point[- ]of[- ]view|first[- ]person)\b/i)
  if (explicit.length) return explicit.length === 1 ? explicit[0]!.name.trim() : null
  const leads = typed(/\b(protagonist|main character|lead|hero|heroine)\b/i)
  return leads.length === 1 ? leads[0]!.name.trim() : null
}

export type NarratorReference = {
  // A line for the REFERENCE block ('' when there is nothing to say).
  line: string
  // First person, but nobody is identified as the narrator.
  unresolved: boolean
}

export function narratorReference(story: string, characters: NarratorCandidate[]): NarratorReference {
  if (!isFirstPerson(story)) return { line: '', unresolved: false }
  const name = resolveNarrator(characters)
  if (!name) return { line: '', unresolved: true }
  return {
    line: `Narrator: this is told in first person by ${name}. Refer to "I" as ${name}; never write "the narrator".`,
    unresolved: false,
  }
}

export const narratorHint = 'This story is told in first person, but no narrator is identified. Set one character\u2019s type to "Narrator" (or "Protagonist") so summaries can name them.'
