import type { Ref } from 'vue'
import { ollamaClient, ollamaRequestOptions } from '~/clients/ollamaClient'
import type { Draft, StoryChapter } from '~/types/storyWriter'
import { SUMMARY_REPLY_TOKENS, type summaryRequestBudget } from '~/utils/contextBudget'
import type { ContextItem } from '~/utils/loreWorkspace'
import { narratorHint, narratorReference } from '~/utils/narrator'
import type { StorySectionSummary } from '~/utils/storySections'
import { makeSummaryMessages, selectSummaryContext } from '~/utils/storySummary'
import {
  buildSummaryPickRequest,
  formatSummaryReference,
  parseSummaryPickResponse,
  summaryPickCandidates,
  summaryPickResponseFormat,
} from '~/utils/summaryContext'

type SectionSummarizerOptions = {
  draft: Draft
  chapter: Readonly<Ref<StoryChapter>>
  status: Ref<string>
  // Every lore entry. The model picks the ones each piece of text needs; Context ticks are not used.
  items: Readonly<Ref<ContextItem[]>>
}

export type SectionToSummarize = { text: string; start: number }

// The one way text gets summarized with context: a model pick of the relevant lore, a reference
// block (who is narrating, the chapter synopsis, the picked entries), earlier summaries as
// background, then the summary itself. Section summaries and the chapter synopsis both use it,
// so a fix to how context is gathered reaches both.
export function useSectionSummarizer(options: SectionSummarizerOptions) {
  const { draft, chapter, status, items } = options

  // Asks the model which characters, places and synopsis entries this text involves, so the
  // summary can name them correctly. It only informs one request and never changes ticks.
  async function pickReference(text: string, background: string[]): Promise<ContextItem[]> {
    const candidates = summaryPickCandidates(items.value)
    if (!candidates.length) return []
    const request = buildSummaryPickRequest({
      items: candidates,
      sectionText: text,
      background,
      chapterSynopsis: chapter.value.synopsis,
      numCtx: draft.numCtx,
    })
    const selected = await ollamaClient.chat({
      label: 'Summary context pick',
      model: draft.model,
      options: ollamaRequestOptions(draft, {
        temperature: Math.min(draft.temperature, 0.2),
        maxTokens: request.outputTokens,
        repeatPenalty: null,
      }),
      format: summaryPickResponseFormat,
      parse: response => parseSummaryPickResponse(response, candidates.length),
      messages: request.messages,
    })
    return [...selected].sort((left, right) => left - right).map(number => candidates[number - 1]!)
  }

  // The narrator line first (it is what stops "the narrator"), then the chapter synopsis and the
  // picked entries within whatever space is left.
  function buildReference(
    story: string,
    picked: ContextItem[],
    maxChars: number,
    chapterSynopsis: string,
  ): string[] {
    const narrator = narratorReference(story, draft.characters)
    const lines = narrator.line ? [narrator.line] : []
    const used = narrator.line ? narrator.line.length + 1 : 0
    return [...lines, ...formatSummaryReference({
      entries: picked,
      chapterSynopsis,
      maxChars: Math.max(0, maxChars - used),
    })]
  }

  // Non-empty when the story is first person and nobody is identified as the narrator.
  const narratorWarning = (story: string) => (narratorReference(story, draft.characters).unresolved ? narratorHint : '')

  // `working` is every summary that may serve as background (those before the section are used).
  async function summarizeSection(
    story: string,
    section: SectionToSummarize,
    working: StorySectionSummary[],
    budget: ReturnType<typeof summaryRequestBudget>,
    where: string,
  ): Promise<{ summary: string; pickFailed: boolean }> {
    const canPick = summaryPickCandidates(items.value).length > 0
    status.value = canPick ? `${where}: choosing context…` : `${where}…`
    const background = selectSummaryContext(story, working, section.start, budget.contextChars)
    // A failed pick should not lose the summary: it falls back to summarizing without lore.
    let picked: ContextItem[] = []
    let pickFailed = false
    if (canPick) {
      try {
        picked = await pickReference(section.text, background)
      } catch {
        pickFailed = true
      }
      status.value = `${where}: writing summary…`
    }
    const reference = buildReference(story, picked, budget.referenceChars, chapter.value.synopsis)
    const response = await ollamaClient.chat({
      label: 'Section summary',
      model: draft.model,
      options: ollamaRequestOptions(draft, {
        temperature: 0.3,
        maxTokens: SUMMARY_REPLY_TOKENS,
        repeatPenalty: null,
      }),
      messages: makeSummaryMessages(section.text, background, reference),
    })
    const summary = response.replace(/\s+/g, ' ').trim()
    if (!summary) throw new Error('Ollama returned an empty section summary.')
    return { summary, pickFailed }
  }

  return { pickReference, buildReference, narratorWarning, summarizeSection }
}
