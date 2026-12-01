import { computed, ref, watch, type Ref } from 'vue'
import type { Draft, StoryChapter } from '~/types/storyWriter'
import { planStorySectionRanges, type StorySectionSummary } from '~/utils/storySections'
import { summaryRequestBudget } from '~/utils/contextBudget'
import type { ContextItem } from '~/utils/loreWorkspace'
import { planSummaryRemap, reattachConfidentSections, type RemapProposal, type RemapStatus } from '~/utils/summaryRemap'
import { useSectionSummarizer } from './useSectionSummarizer'

type StorySummaryOptions = {
  draft: Draft
  chapter: Readonly<Ref<StoryChapter>>
  generating: Ref<boolean>
  error: Ref<string>
  status: Ref<string>
  // Every lore entry. The model picks the ones each section needs; Context ticks are not used.
  items: Readonly<Ref<ContextItem[]>>
}

// What to do with a summary whose section no longer matches the story verbatim.
export type RemapChoice = 'reattach' | 'resummarize' | 'remove' | 'leave'
export type RemapReview = RemapProposal & { choice: RemapChoice }

// Sensible starting points the writer can change per section: lightly edited sections keep their
// summary, noticeably changed ones get a fresh summary, and lost ones are left alone.
const defaultChoice: Record<RemapStatus, RemapChoice> = {
  confident: 'reattach',
  changed: 'resummarize',
  lost: 'leave',
}


export function useStorySummaries(options: StorySummaryOptions) {
  const summarizing = ref(false)
  const { draft, chapter, generating, error, status, items } = options
  const remapProposals = ref<RemapReview[]>([])
  const remapUndo = ref<{ chapterId: string; summaries: StorySectionSummary[]; key: string } | null>(null)

  // Proposals and undo belong to one chapter's summaries.
  watch(() => chapter.value.id, () => {
    remapProposals.value = []
    remapUndo.value = null
  })

  const { summarizeSection, narratorWarning } = useSectionSummarizer({ draft, chapter, status, items })

  // `replace` rebuilds every section from scratch. New summaries are collected separately and
  // only swapped in once all of them succeed, so a failed run (Ollama stopping, an oversized
  // paragraph) leaves the existing sections untouched. Later sections still get the new earlier
  // summaries as background, because the working list is what the context is drawn from.
  async function summarizeOlderSections(story = chapter.value.story, flush = true, replace = false) {
    if (summarizing.value || generating.value) return
    if (!draft.model) {
      error.value = 'Choose an Ollama model before summarizing story sections.'
      return
    }
    summarizing.value = true
    error.value = ''
    try {
      const budget = summaryRequestBudget(draft.numCtx)
      const working: StorySectionSummary[] = replace ? [] : chapter.value.summaries

      // Sections whose text was only lightly edited are reattached to where they now sit, so those
      // paragraphs count as covered instead of being summarized again (and paid for twice).
      const reattached = replace ? 0 : reattachConfidentSections(story, chapter.value.summaries)
      const reattachNote = reattached
        ? `re-attached ${reattached} edited section${reattached === 1 ? '' : 's'}`
        : ''

      const sections = planStorySectionRanges(
        story,
        working,
        Math.max(1, Math.floor(draft.writerParagraphs) || 3),
        Math.max(1, Math.floor(draft.sectionParagraphs) || 4),
        flush,
        budget.sourceChars,
      )
      // Automatic summaries wait for complete sections; manual summarizing flushes eligible prose.
      if (!sections.length) {
        if (replace) {
          chapter.value.summaries = []
          status.value = 'Cleared sections; no older paragraphs to summarize yet'
        } else if (reattachNote) {
          status.value = `No new sections to summarize; ${reattachNote}`
        } else if (flush) {
          status.value = 'No older sections need summarizing yet'
        }
        return
      }
      for (const section of sections) {
        if (section.text.length > budget.sourceChars) {
          throw new Error('A paragraph is longer than the summarizer context budget. Increase the context size or split that paragraph.')
        }
      }

      const produced: StorySectionSummary[] = []
      let pickFailures = 0
      for (const [index, section] of sections.entries()) {
        const result = await summarizeSection(
          story,
          section,
          working,
          budget,
          `Summarizing section ${index + 1} of ${sections.length}`,
        )
        if (result.pickFailed) pickFailures++
        const entry = {
          id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          source: section.text,
          summary: result.summary,
        }
        produced.push(entry)
        // In replace mode `working` is the fresh list; otherwise it is the chapter's own list.
        if (replace) working.push(entry)
        else chapter.value.summaries.push(entry)
      }
      if (replace) chapter.value.summaries = produced
      const count = produced.length
      const notes = [
        pickFailures
          ? `context pick failed for ${pickFailures} section${pickFailures === 1 ? '' : 's'}; those summaries used no lore`
          : '',
        reattachNote,
      ].filter(Boolean)
      const warning = narratorWarning(story)
      status.value = (replace
        ? `Re-summarized ${count} section${count === 1 ? '' : 's'}`
        : `Summarized ${count} older section${count === 1 ? '' : 's'}`)
        + (notes.length ? ` (${notes.join('; ')})` : '')
        + (warning ? `. ${warning}` : '')
    } catch (cause) {
      error.value = cause instanceof Error ? `Summary failed: ${cause.message}` : 'Summary failed.'
      status.value = replace ? 'Existing sections were kept' : ''
    } finally {
      summarizing.value = false
    }
  }

  function resummarizeAllSections() {
    return summarizeOlderSections(chapter.value.story, true, true)
  }

  // ---- Re-mapping summaries to an edited story -------------------------------------------------

  // Works out, without any model call, where each no-longer-matching summary now belongs.
  function planRemap() {
    if (summarizing.value || generating.value) return
    const proposals = planSummaryRemap(chapter.value.story, chapter.value.summaries)
    remapProposals.value = proposals.map(proposal => ({ ...proposal, choice: defaultChoice[proposal.status] }))
    if (!proposals.length) {
      status.value = 'Every section still matches the story'
      return
    }
    const count = (kind: RemapStatus) => proposals.filter(proposal => proposal.status === kind).length
    status.value = `${proposals.length} section${proposals.length === 1 ? '' : 's'} need attention: ${count('confident')} matched, ${count('changed')} changed, ${count('lost')} not found`
  }

  const summariesKey = () => JSON.stringify(chapter.value.summaries.map(item => [item.id, item.source, item.summary]))
  const canUndoRemap = computed(() =>
    remapUndo.value !== null
    && remapUndo.value.chapterId === chapter.value.id
    && remapUndo.value.key === summariesKey(),
  )

  // Applies each section's chosen action. Reattaching and removing are instant; re-summarizing is
  // the only part that calls the model, and only for the sections the writer chose.
  async function applyRemap() {
    if (summarizing.value || generating.value) return
    const reviews = remapProposals.value
    if (!reviews.length) return
    const wantsSummaries = reviews.some(review => review.choice === 'resummarize' && review.newSource)
    if (wantsSummaries && !draft.model) {
      error.value = 'Choose an Ollama model before re-summarizing sections.'
      return
    }

    summarizing.value = true
    error.value = ''
    const before = chapter.value.summaries.map(item => ({ ...item }))
    let reattached = 0
    let removed = 0
    let resummarized = 0
    let pickFailures = 0
    try {
      const removals = new Set<string>()
      const resummarize: RemapReview[] = []
      for (const review of reviews) {
        const summary = chapter.value.summaries.find(item => item.id === review.id)
        if (!summary) continue
        if (review.choice === 'remove') {
          removals.add(review.id)
        } else if (review.choice === 'reattach' && review.newSource) {
          summary.source = review.newSource
          reattached++
        } else if (review.choice === 'resummarize' && review.newSource) {
          resummarize.push(review)
        }
      }
      if (removals.size) {
        chapter.value.summaries = chapter.value.summaries.filter(item => !removals.has(item.id))
        removed = removals.size
      }

      const story = chapter.value.story
      const budget = summaryRequestBudget(draft.numCtx)
      for (const [index, review] of resummarize.entries()) {
        const summary = chapter.value.summaries.find(item => item.id === review.id)
        if (!summary) continue
        if (review.newSource.length > budget.sourceChars) {
          throw new Error('A section has grown too large to summarize at this context size. Reattach it instead, or increase the context size.')
        }
        const result = await summarizeSection(
          story,
          { text: review.newSource, start: review.start },
          chapter.value.summaries.filter(item => item.id !== review.id),
          budget,
          `Re-summarizing section ${index + 1} of ${resummarize.length}`,
        )
        if (result.pickFailed) pickFailures++
        // The section now sits in a new place with new text; its identity and order are kept.
        summary.source = review.newSource
        summary.summary = result.summary
        resummarized++
      }
    } catch (cause) {
      error.value = cause instanceof Error ? `Re-summarize failed: ${cause.message}` : 'Re-summarize failed.'
    } finally {
      summarizing.value = false
    }

    const changed = reattached + removed + resummarized
    if (changed) {
      remapUndo.value = { chapterId: chapter.value.id, summaries: before, key: summariesKey() }
    }
    const parts = [
      reattached ? `re-attached ${reattached}` : '',
      resummarized ? `re-summarized ${resummarized}` : '',
      removed ? `removed ${removed}` : '',
      pickFailures ? `context pick failed for ${pickFailures}` : '',
    ].filter(Boolean)
    if (!error.value) status.value = parts.length ? `Re-mapped sections: ${parts.join(', ')}` : 'Nothing to apply'
    // Whatever is still unresolved (left alone, or not reached after a failure) stays in review.
    const remaining = planSummaryRemap(chapter.value.story, chapter.value.summaries)
    remapProposals.value = remaining.map(proposal => ({
      ...proposal,
      choice: reviews.find(review => review.id === proposal.id)?.choice === 'leave' ? 'leave' : defaultChoice[proposal.status],
    }))
  }

  function undoRemap() {
    if (!canUndoRemap.value || !remapUndo.value) return
    chapter.value.summaries = remapUndo.value.summaries.map(item => ({ ...item }))
    remapUndo.value = null
    status.value = 'Restored the previous sections'
    remapProposals.value = []
  }

  function clearRemap() {
    remapProposals.value = []
  }

  return {
    summarizing,
    summarizeOlderSections,
    resummarizeAllSections,
    remapProposals,
    canUndoRemap,
    planRemap,
    applyRemap,
    undoRemap,
    clearRemap,
  }
}
