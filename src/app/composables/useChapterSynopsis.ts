import { computed, ref, type Ref } from 'vue'
import { ollamaClient, ollamaRequestOptions } from '~/clients/ollamaClient'
import type { Draft, StoryChapter } from '~/types/storyWriter'
import {
  allChapterStructureBudget,
  chapterSynopsisBudget,
  SUMMARY_REPLY_TOKENS,
  summaryRequestBudget,
} from '~/utils/contextBudget'
import {
  buildAllChapterStructureContext,
  buildChapterSynopsisContext,
  chapterStructureResponseFormat,
  parseChapterStructureResponse,
} from '~/utils/chapterSynopsis'
import {
  chapterDigestMergeSystem,
  chapterSynopsisSystem,
  groupLines,
  makeSynopsisMessages,
  planChapterDigest,
} from '~/utils/chapterDigest'
import { formatLoreForPrompt, type ContextItem } from '~/utils/loreWorkspace'
import { narratorReference } from '~/utils/narrator'
import { reattachConfidentSections } from '~/utils/summaryRemap'
import type { StorySectionSummary } from '~/utils/storySections'
import { useSectionSummarizer } from './useSectionSummarizer'

type ChapterSynopsisOptions = {
  draft: Draft
  chapter: Ref<StoryChapter>
  generating: Ref<boolean>
  summarizing: Ref<boolean>
  revisingFeedback: Ref<boolean>
  proofreading: Ref<boolean>
  error: Ref<string>
  status: Ref<string>
  // Every lore entry, for the model to pick from when naming people and places in the synopsis.
  items: Readonly<Ref<ContextItem[]>>
}

const chapterStructureSystem = 'Create a detailed, actionable story structure for one chapter, written as a chapter synopsis in past tense. Include the opening situation, major events in order, the central conflict, a meaningful turning point or climax, and the outcome or transition. Name important characters and concrete changes, with enough detail to guide drafting. Return only the structure.'
const allChapterStructureSystem = 'Return a JSON object with a chapters array. Each item must contain a title and a detailed synopsis. Preserve existing chapter order and return an item for each existing chapter; append additional chapters only when required by the story. Keep each synopsis actionable, in past tense, and describe major events, conflict, turning point, and outcome. Follow the user’s structure direction.'
export function useChapterSynopsis(options: ChapterSynopsisOptions) {
  const fixingSynopsis = ref(false)
  const generatingSynopsisId = ref<string | null>(null)
  const generatingAllStructure = ref(false)
  const busy = computed(() =>
    fixingSynopsis.value || generatingSynopsisId.value !== null || generatingAllStructure.value,
  )
  const {
    draft,
    chapter,
    generating,
    summarizing,
    revisingFeedback,
    proofreading,
    error,
    status,
    items,
  } = options
  const summarizer = useSectionSummarizer({ draft, chapter, status, items })

  function canStart() {
    if (busy.value || generating.value || summarizing.value || revisingFeedback.value || proofreading.value) return false
    if (!draft.model) {
      error.value = 'Choose an Ollama model before generating a chapter synopsis.'
      return false
    }
    return true
  }

  // Rebuilds the chapter synopsis from what the chapter already says about itself: the section
  // summaries it has (which were written with lore context), plus fresh summaries only for text no
  // summary covers. The synopsis call then gets the same reference block (who is narrating, the
  // relevant lore) so names stay right and "the narrator" gives way to a name.
  async function fixChapterSynopsis() {
    if (!canStart()) return
    if (!chapter.value.story.trim()) {
      error.value = 'Write some story text before fixing the chapter synopsis.'
      return
    }
    fixingSynopsis.value = true
    error.value = ''
    status.value = 'Reading this chapter…'
    try {
      const story = chapter.value.story
      const { inputChars, outputTokens } = chapterSynopsisBudget(draft.numCtx)
      const budget = summaryRequestBudget(draft.numCtx)

      // Lightly edited sections keep their summaries, so only genuinely new text is summarized.
      reattachConfidentSections(story, chapter.value.summaries)
      const pieces = planChapterDigest(story, chapter.value.summaries, budget.sourceChars)
      const uncovered = pieces.filter(piece => piece.kind === 'text').length

      // Fresh summaries for uncovered text, in story order, each seeing the summaries before it.
      // They are used for this synopsis only: the newest paragraphs are deliberately left out of
      // the saved section summaries so the writer keeps seeing them verbatim.
      const working: StorySectionSummary[] = chapter.value.summaries.map(item => ({ ...item }))
      let digest: string[] = []
      let pickFailures = 0
      let written = 0
      for (const piece of pieces) {
        if (piece.kind === 'summary') {
          digest.push(`- ${piece.summary}`)
          continue
        }
        written++
        const result = await summarizer.summarizeSection(
          story,
          { text: piece.text, start: piece.start },
          working,
          budget,
          `Summarizing uncovered text (${written} of ${uncovered})`,
        )
        if (result.pickFailed) pickFailures++
        working.push({ id: `digest-${written}`, source: piece.text, summary: result.summary })
        digest.push(`- ${result.summary}`)
      }

      // A very long chapter may have more summaries than the synopsis call can hold: condense
      // consecutive batches (names and order preserved) until it fits.
      const narrator = narratorReference(story, draft.characters)
      const referenceBudget = Math.floor(inputChars * 0.2)
      const digestBudget = inputChars - chapterSynopsisSystem.length - referenceBudget - 200
      if (digestBudget < 300) {
        throw new Error('The context window is too small to write a chapter synopsis from summaries. Increase the context size.')
      }
      while (digest.join('\n').length > digestBudget) {
        const batches = groupLines(digest, inputChars - chapterDigestMergeSystem.length - 200)
        if (batches.length >= digest.length) {
          throw new Error('Could not condense the chapter summaries to fit the model context.')
        }
        const merged: string[] = []
        for (const [index, batch] of batches.entries()) {
          status.value = `Condensing chapter summaries (${index + 1}/${batches.length})…`
          const response = await ollamaClient.chat({
            label: 'Chapter summary (merge)',
            model: draft.model,
            options: ollamaRequestOptions(draft, {
              temperature: 0.2,
              maxTokens: SUMMARY_REPLY_TOKENS,
              repeatPenalty: null,
            }),
            messages: [
              { role: 'system', content: chapterDigestMergeSystem },
              { role: 'user', content: `${narrator.line ? `${narrator.line}\n\n` : ''}Summaries:\n${batch.join('\n')}` },
            ],
          })
          if (!response.trim()) throw new Error('Ollama returned an empty story summary.')
          merged.push(`- ${response.replace(/\s+/g, ' ').trim()}`)
        }
        digest = merged
      }

      // Who and what the whole chapter involves: one more pick, over the digest.
      status.value = 'Choosing context for the synopsis…'
      let picked: ContextItem[] = []
      try {
        const digestText = digest.join('\n')
        const pickable = Math.floor(inputChars * 0.4)
        picked = await summarizer.pickReference(
          digestText.length > pickable ? digestText.slice(0, pickable) : digestText,
          [],
        )
      } catch {
        pickFailures++
      }
      // The synopsis being replaced is not reference: it may be the very thing that is wrong.
      const reference = summarizer.buildReference(story, picked, referenceBudget, '')

      status.value = 'Writing the chapter synopsis…'
      const synopsis = await ollamaClient.chat({
        label: 'Chapter synopsis (from summaries)',
        model: draft.model,
        options: ollamaRequestOptions(draft, {
          temperature: 0.2,
          maxTokens: outputTokens,
          repeatPenalty: null,
        }),
        messages: makeSynopsisMessages(digest, reference),
      })
      if (!synopsis.trim()) throw new Error('Ollama returned an empty chapter synopsis.')
      chapter.value.synopsis = synopsis.trim()

      const warning = summarizer.narratorWarning(story)
      const notes = [
        written ? `${written} uncovered passage${written === 1 ? '' : 's'} summarized` : 'built from existing summaries',
        pickFailures ? `context pick failed ${pickFailures} time${pickFailures === 1 ? '' : 's'}; those steps used no lore` : '',
      ].filter(Boolean)
      status.value = `Chapter synopsis updated (${notes.join('; ')})${warning ? `. ${warning}` : ''}`
    } catch (cause) {
      error.value = cause instanceof Error ? `Could not fix chapter synopsis: ${cause.message}` : 'Could not fix chapter synopsis.'
      status.value = ''
    } finally {
      fixingSynopsis.value = false
    }
  }

  async function generateChapterSynopsis(chapterId: string) {
    if (!canStart()) return
    const target = draft.chapters.find(item => item.id === chapterId)
    if (!target) {
      error.value = 'Could not find the chapter to generate a synopsis for.'
      return
    }
    generatingSynopsisId.value = chapterId
    error.value = ''
    status.value = `Generating story structure for ${target.title.trim() || 'chapter'}…`
    try {
      const budget = chapterSynopsisBudget(draft.numCtx)
      const context = buildChapterSynopsisContext(
        target,
        draft.chapters,
        formatLoreForPrompt(draft),
        budget.inputChars - chapterStructureSystem.length,
        draft.structurePrompt,
      )
      const response = await ollamaClient.chat({
        label: 'Chapter synopsis (planning)',
        model: draft.model,
        options: ollamaRequestOptions(draft, {
          temperature: 0.4,
          maxTokens: budget.outputTokens,
          repeatPenalty: null,
        }),
        messages: [
          { role: 'system', content: chapterStructureSystem },
          { role: 'user', content: context.context },
        ],
      })
      if (!response.trim()) throw new Error('Ollama returned an empty chapter synopsis.')
      target.synopsis = response.trim()
      status.value = context.clipped
        ? 'Story structure generated (some context was clipped to fit the model budget)'
        : 'Story structure generated'
    } catch (cause) {
      error.value = cause instanceof Error ? `Could not generate story structure: ${cause.message}` : 'Could not generate story structure.'
      status.value = ''
    } finally {
      generatingSynopsisId.value = null
    }
  }

  async function generateAllChapterStructure() {
    if (!canStart()) return
    generatingAllStructure.value = true
    error.value = ''
    status.value = 'Generating structure for all chapters…'
    try {
      const existingChapterCount = draft.chapters.length
      const { outputTokens, inputChars } = allChapterStructureBudget(draft.numCtx, existingChapterCount)
      if (inputChars < 500) {
        throw new Error('The context window is too small for a full structure response. Increase the context size or reduce the chapter count.')
      }
      const context = buildAllChapterStructureContext(
        draft.chapters,
        formatLoreForPrompt(draft),
        draft.structurePrompt,
        inputChars - allChapterStructureSystem.length,
      )
      const structures = await ollamaClient.chat({
        label: 'Chapter structure (all chapters)',
        model: draft.model,
        options: ollamaRequestOptions(draft, {
          temperature: 0.4,
          maxTokens: outputTokens,
          repeatPenalty: null,
        }),
        format: chapterStructureResponseFormat,
        parse: text => parseChapterStructureResponse(text, draft.chapters.length),
        messages: [
          { role: 'system', content: allChapterStructureSystem },
          { role: 'user', content: context.context },
        ],
      })
      for (let index = 0; index < draft.chapters.length; index += 1) {
        const chapter = draft.chapters[index]!
        const structure = structures[index]!
        chapter.title = structure.title
        chapter.synopsis = structure.synopsis
      }
      for (const structure of structures.slice(draft.chapters.length)) {
        draft.chapters.push({
          id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          title: structure.title,
          synopsis: structure.synopsis,
          story: '',
          summaries: [],
          feedback: [],
          feedbackRevisions: [],
        })
      }
      const addedCount = structures.length - existingChapterCount
      status.value = context.clipped
        ? `Generated structure for ${structures.length} chapters${addedCount ? ` (added ${addedCount})` : ''}; some prompt context was clipped`
        : `Generated structure for ${structures.length} chapters${addedCount ? ` (added ${addedCount})` : ''}`
    } catch (cause) {
      error.value = cause instanceof Error
        ? `Could not generate all chapter structures: ${cause.message}`
        : 'Could not generate all chapter structures.'
      status.value = ''
    } finally {
      generatingAllStructure.value = false
    }
  }

  return {
    busy,
    fixingSynopsis,
    generatingSynopsisId,
    generatingAllStructure,
    fixChapterSynopsis,
    generateChapterSynopsis,
    generateAllChapterStructure,
  }
}
