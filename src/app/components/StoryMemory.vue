<script setup lang="ts">
import { computed, nextTick, onMounted, onUpdated, ref, watch } from 'vue'
import type { RemapReview } from '~/composables/useStorySummaries'
import { locateSection, type StorySectionSummary } from '~/utils/storySections'

const props = defineProps<{
  story: string
  busy: boolean
  modelAvailable: boolean
  activeSummaryId: string | null
  visible: boolean
  canUndoRemap: boolean
}>()

const summaries = defineModel<StorySectionSummary[]>({ required: true })
// The writer's choice for each section lives on its proposal, so it is edited in place.
const remap = defineModel<RemapReview[]>('remap', { required: true })
const emit = defineEmits<{
  summarize: []
  resummarize: []
  remapPlan: []
  remapApply: []
  remapClear: []
  remapUndo: []
  remove: [id: string]
  hover: [id: string | null]
}>()
const memoryPanel = ref<HTMLElement | null>(null)

function confirmResummarize() {
  const count = summaries.value.length
  const message = count
    ? `Clear ${count} existing section${count === 1 ? '' : 's'} (including any summaries you edited) and summarize the story again?`
    : 'Summarize the whole story again?'
  if (window.confirm(message)) emit('resummarize')
}

// Sections whose text was edited since they were summarized: matched by their anchors ("Story
// edited") or not matched at all ("Source unavailable").
const staleCount = computed(() => summaries.value.filter((section) => {
  const location = locateSection(props.story, section)
  return !location || location.stale
}).length)

const sectionNumber = (id: string) => summaries.value.findIndex(section => section.id === id) + 1
const summaryOf = (id: string) => {
  const text = summaries.value.find(section => section.id === id)?.summary ?? ''
  return text.length > 170 ? `${text.slice(0, 170)}…` : text
}
const matchLabel = (item: RemapReview) => {
  if (item.status === 'lost') return 'Not found'
  const percent = item.score >= 1 ? 100 : Math.min(99, Math.round(item.score * 100))
  return `${item.status === 'confident' ? 'Matched' : 'Changed'} · ${percent}%`
}

const applyLabel = computed(() => {
  const count = (choice: RemapReview['choice']) => remap.value.filter(item => item.choice === choice).length
  const parts = [
    count('reattach') ? `${count('reattach')} re-attached` : '',
    count('resummarize') ? `${count('resummarize')} new summar${count('resummarize') === 1 ? 'y' : 'ies'}` : '',
    count('remove') ? `${count('remove')} removed` : '',
  ].filter(Boolean)
  return parts.length ? `Apply: ${parts.join(', ')}` : 'Nothing selected'
})
const hasActions = computed(() => remap.value.some(item => item.choice !== 'leave'))

function sourcePreview(source: string) {
  const text = source.replace(/\s+/g, ' ').trim()
  return text.length > 110 ? `${text.slice(0, 110)}…` : text
}

function resizeSummary(event: Event) {
  const textarea = event.target
  if (!(textarea instanceof HTMLTextAreaElement)) return
  textarea.style.height = 'auto'
  textarea.style.height = `${textarea.scrollHeight}px`
}

function resizeSummaries() {
  memoryPanel.value?.querySelectorAll<HTMLTextAreaElement>('.memory-card textarea').forEach((textarea) => {
    textarea.style.height = 'auto'
    textarea.style.height = `${textarea.scrollHeight}px`
  })
}

onMounted(resizeSummaries)
onUpdated(resizeSummaries)
watch(() => props.visible, async (visible) => {
  if (visible) {
    await nextTick()
    resizeSummaries()
  }
})
</script>

<template>
  <section ref="memoryPanel" class="memory-panel">
    <div class="memory-heading">
      <div>
        <p class="eyebrow">LONG-TERM CONTEXT</p>
        <h1>Story memory</h1>
      </div>
      <span class="count-pill">{{ summaries.length }} sections</span>
    </div>
    <p class="section-description">
      Older paragraphs are summarized here and sent with the recent draft when you write.
      The story itself remains unchanged.
    </p>
    <button
      class="summarize-button"
      type="button"
      :disabled="busy || !modelAvailable || !story.trim()"
      @click="emit('summarize')"
    >
      {{ busy ? 'Summarizing…' : 'Summarize older sections' }}
    </button>
    <button
      class="summarize-button summarize-button-secondary"
      type="button"
      :disabled="busy || !modelAvailable || !story.trim()"
      @click="confirmResummarize"
    >
      Clear &amp; re-summarize all sections
    </button>
    <div v-if="staleCount && !remap.length" class="memory-remap-hint">
      <p>
        {{ staleCount }} section{{ staleCount === 1 ? '' : 's' }} no longer match{{ staleCount === 1 ? 'es' : '' }} the story exactly.
        Re-mapping finds where they now sit without using the model.
      </p>
      <button class="summarize-button" type="button" :disabled="busy" @click="emit('remapPlan')">
        Re-map to story
      </button>
    </div>
    <p v-if="canUndoRemap" class="memory-remap-undo" role="status">
      Sections re-mapped.
      <button type="button" :disabled="busy" @click="emit('remapUndo')">Undo</button>
    </p>
    <div v-if="remap.length" class="remap-review" aria-label="Re-map review">
      <footer class="remap-footer">
        <button class="summarize-button" type="button" :disabled="busy || !hasActions" @click="emit('remapApply')">
          {{ busy ? 'Working…' : applyLabel }}
        </button>
        <button class="summarize-button summarize-button-secondary" type="button" :disabled="busy" @click="emit('remapClear')">
          Dismiss
        </button>
      </footer>
      <div class="memory-list">
        <article
          v-for="item in remap"
          :key="item.id"
          class="memory-card remap-card"
          :class="`remap-card-${item.status}`"
        >
          <header>
            <span class="memory-number">SECTION {{ sectionNumber(item.id) }}</span>
            <span class="remap-badge" :class="`remap-badge-${item.status}`">{{ matchLabel(item) }}</span>
          </header>
          <p class="remap-summary">{{ summaryOf(item.id) }}</p>
          <p class="remap-excerpt">
            <span class="remap-excerpt-label">{{ item.status === 'lost' ? 'Was' : 'Now' }}</span>
            {{ sourcePreview(item.status === 'lost' ? item.oldSource : item.newSource) }}
          </p>
          <label class="remap-choice">
            <span>Action</span>
            <select v-model="item.choice" :disabled="busy" :aria-label="`Action for section ${sectionNumber(item.id)}`">
              <template v-if="item.status !== 'lost'">
                <option value="reattach">Keep summary, re-attach</option>
                <option value="resummarize" :disabled="!modelAvailable">Write a new summary</option>
                <option value="leave">Leave as is</option>
              </template>
              <template v-else>
                <option value="leave">Leave as is</option>
                <option value="remove">Remove this summary</option>
              </template>
            </select>
          </label>
        </article>
      </div>
    </div>
    <div v-else-if="summaries.length" class="memory-list">
      <article
        v-for="(section, index) in summaries"
        :key="section.id"
        class="memory-card"
        :class="{ 'memory-card-active': activeSummaryId === section.id }"
        @mouseenter="emit('hover', section.id)"
        @mouseleave="emit('hover', null)"
        @focusin="emit('hover', section.id)"
        @focusout="emit('hover', null)"
      >
        <header>
          <span class="memory-number">SECTION {{ index + 1 }}</span>
          <span v-if="!locateSection(story, section)" class="memory-stale">Source unavailable</span>
          <span v-else-if="locateSection(story, section)?.stale" class="memory-stale">Story edited</span>
          <button
            class="memory-remove"
            type="button"
            :aria-label="`Remove summary ${index + 1}`"
            @click="emit('remove', section.id)"
          >×</button>
        </header>
        <textarea
          v-model="section.summary"
          :aria-label="`Summary of section ${index + 1}`"
          rows="1"
          @input="resizeSummary"
        />
        <details class="memory-source">
          <summary>Original story excerpt</summary>
          <p>{{ sourcePreview(section.source) }}</p>
        </details>
      </article>
    </div>
    <div v-else class="memory-empty">
      <span aria-hidden="true">✦</span>
      <p>Summaries will appear as your story grows. The newest paragraphs stay in full so the next continuation has the immediate context.</p>
    </div>
  </section>
</template>
