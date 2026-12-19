import type { StorySectionSummary } from '~/utils/storySections'
import type { StoryFeedback } from '~/utils/storyFeedback'
import type { ContextSection, LoreNote } from '~/utils/loreWorkspace'

export type PromptMode = 'instruct' | 'continue'

export type StoryChapter = {
  id: string
  title: string
  synopsis: string
  story: string
  summaries: StorySectionSummary[]
  feedback: StoryFeedback[]
  feedbackRevisions: FeedbackRevision[]
}

export type Draft = {
  schemaVersion: number
  // Shown on the reading view's title page; both are optional.
  storyTitle: string
  storyAuthor: string
  synopsisSections: ContextSection[]
  guidanceSections: ContextSection[]
  // Ids of context entries unticked for the next scene. Stored as exclusions so new entries
  // are included by default.
  disabledContextIds: string[]
  // When on, Write next first lets the model re-tick the context entries for the coming scene.
  autoPickContextOnWrite: boolean
  characters: LoreNote[]
  setting: LoreNote[]
  chapters: StoryChapter[]
  activeChapterId: string
  structurePrompt: string
  prompt: string
  model: string
  mode: PromptMode
  temperature: number
  maxTokens: number
  // Paragraphs to write per "Write next"; 0 lets the model run until it stops or hits Max tokens.
  paragraphsToWrite: number
  numCtx: number
  repeatPenalty: number
  writerParagraphs: number
  sectionParagraphs: number
}

export type FeedbackRevision = {
  id: string
  instruction: string
  before: string
  after: string
  appliedAt: number
}
