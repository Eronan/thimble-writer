<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type { StoryChapter } from '~/types/storyWriter'
import {
  bookMetrics,
  chapterAtScroll,
  clampView,
  pageLabel,
  scrollLeftForView,
  viewAfterReflow,
  viewOfOffset,
  type BookMetrics,
} from '~/utils/bookPaging'
import { buildReadingDocument } from '~/utils/readingDocument'
import {
  defaultReadingPrefs,
  normalizeReadingPrefs,
  READER_FONT_SCALES,
  type ReadingPrefs,
} from '~/utils/readingPrefs'

const props = defineProps<{
  chapters: StoryChapter[]
  activeChapterId: string
}>()

const title = defineModel<string>('title', { required: true })
const author = defineModel<string>('author', { required: true })

const STORAGE_KEY = 'thimble-writer-reading'

// How you like to read lives in the browser, not in the story draft.
const prefs = reactive<ReadingPrefs>({ ...defaultReadingPrefs })
const prefsReady = ref(false)

const doc = computed(() => buildReadingDocument({
  title: title.value,
  author: author.value,
  chapters: props.chapters.map(chapter => ({ id: chapter.id, title: chapter.title, story: chapter.story })),
  onlyChapterId: prefs.scope === 'current' ? props.activeChapterId : null,
}))

const scale = computed(() => READER_FONT_SCALES[prefs.fontStep] ?? 1)
const stats = computed(() => {
  const { chapters, words, minutes } = doc.value
  if (!chapters.length) return ''
  return `${chapters.length} chapter${chapters.length === 1 ? '' : 's'} · ${words.toLocaleString()} words · about ${minutes} min`
})

// ---- Book mode: the text flows into columns; a page turn scrolls the window by one view ---------

const pagesEl = ref<HTMLElement | null>(null)
const view = ref(0)
const columnsPerView = ref(1)
const metrics = ref<BookMetrics>({ step: 1, views: 1, pages: 1, columns: 1 })
const currentChapterId = ref('')

const label = computed(() => pageLabel(view.value, metrics.value))
const progress = computed(() => `${Math.round(((view.value + 1) / metrics.value.views) * 100)}%`)

function chapterAtView(index: number): string {
  const el = pagesEl.value
  if (!el) return ''
  let found = ''
  for (const chapter of el.querySelectorAll<HTMLElement>('[data-chapter-id]')) {
    if (viewOfOffset(chapter.offsetLeft, metrics.value.step) <= index) found = chapter.dataset.chapterId ?? ''
  }
  return found
}

function showView(index: number, smooth: boolean) {
  const el = pagesEl.value
  if (!el) return
  const next = clampView(index, metrics.value.views)
  view.value = next
  const left = scrollLeftForView(next, metrics.value.step)
  const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (typeof el.scrollTo === 'function') el.scrollTo({ left, behavior: smooth && !calm ? 'smooth' : 'auto' })
  else el.scrollLeft = left
  currentChapterId.value = chapterAtView(next)
}

// Reads the window and the text's real size, then keeps the reader at about the same place.
async function measure() {
  const el = pagesEl.value
  if (!el) return
  const wanted = 2
  if (wanted !== columnsPerView.value) {
    columnsPerView.value = wanted
    await nextTick()
  }
  const gap = Number.parseFloat(getComputedStyle(el).columnGap) || 0
  const previousViews = metrics.value.views
  metrics.value = bookMetrics({
    viewportWidth: el.clientWidth,
    scrollWidth: el.scrollWidth,
    gap,
    columns: columnsPerView.value,
  })
  const kept = previousViews === metrics.value.views
    ? clampView(view.value, metrics.value.views)
    : viewAfterReflow(view.value, previousViews, metrics.value.views)
  showView(kept, false)
}

// ---- Scroll mode: the page scrolls, so follow which chapter is on screen ----------------------

// A chapter counts as current once its heading is within about this far of the top, under the
// sticky chapter bar.
const SCROLL_LINE = 90
let scrollFrame = 0

function updateScrollChapter() {
  scrollFrame = 0
  if (prefs.mode !== 'scroll') return
  const chapters = Array.from(document.querySelectorAll<HTMLElement>('.reader-scroll [data-chapter-id]'))
  if (!chapters.length) return
  const index = chapterAtScroll(chapters.map(chapter => chapter.getBoundingClientRect().top), SCROLL_LINE)
  currentChapterId.value = chapters[index]?.dataset.chapterId ?? ''
}

function onScroll() {
  if (!scrollFrame) scrollFrame = requestAnimationFrame(updateScrollChapter)
}

const next = () => showView(view.value + 1, true)
const previous = () => showView(view.value - 1, true)

function jumpToChapter(id: string) {
  if (!id) return
  if (prefs.mode === 'scroll') {
    const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    document.getElementById(`reader-chapter-${id}`)?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' })
    currentChapterId.value = id
    return
  }
  const target = pagesEl.value?.querySelector<HTMLElement>(`[data-chapter-id="${id.replace(/"/g, '\\"')}"]`)
  if (target) showView(viewOfOffset(target.offsetLeft, metrics.value.step), true)
}

// Listens on the window, not the view: after clicking a button (such as "Book") focus is on that
// button, and the arrow keys should still turn pages.
function onKey(event: KeyboardEvent) {
  if (prefs.mode !== 'book' || event.ctrlKey || event.metaKey || event.altKey) return
  const target = event.target as HTMLElement | null
  // Typing in a field, or moving through a dropdown, keeps its normal meaning.
  if (target?.closest('input, select, textarea, [contenteditable="true"]')) return
  // So does Space on a focused button or link.
  if (event.key === ' ' && target?.closest('button, a')) return
  const keys: Record<string, () => void> = {
    ArrowRight: next,
    PageDown: next,
    ' ': next,
    ArrowLeft: previous,
    PageUp: previous,
    Home: () => showView(0, true),
    End: () => showView(metrics.value.views - 1, true),
  }
  const action = keys[event.key]
  if (!action) return
  event.preventDefault()
  action()
}

// A tap on the left or right edge of the page turns it, and a swipe does too.
let pointerStart: { x: number; y: number } | null = null
function onPointerDown(event: PointerEvent) {
  pointerStart = { x: event.clientX, y: event.clientY }
}
function onPointerUp(event: PointerEvent) {
  const start = pointerStart
  pointerStart = null
  const el = pagesEl.value
  if (!start || !el) return
  const dx = event.clientX - start.x
  const dy = event.clientY - start.y
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 2) {
    if (dx < 0) next()
    else previous()
    return
  }
  if (Math.abs(dx) > 8 || Math.abs(dy) > 8) return
  // Selecting text is not a page turn.
  if (window.getSelection?.()?.toString()) return
  const rect = el.getBoundingClientRect()
  const fraction = rect.width ? (event.clientX - rect.left) / rect.width : 0.5
  if (fraction < 0.3) previous()
  else if (fraction > 0.7) next()
}

// ---- Print / Save as PDF ----------------------------------------------------------------------

function print() {
  // Browsers name the saved PDF after the page title.
  const originalTitle = document.title
  document.title = doc.value.title || 'Story'
  const restore = () => {
    document.title = originalTitle
    window.removeEventListener('afterprint', restore)
  }
  window.addEventListener('afterprint', restore)
  window.print()
}

// @page cannot use variables, so the chosen paper size is written into a small stylesheet.
let pageStyle: HTMLStyleElement | null = null
function applyPaper() {
  if (!pageStyle) {
    pageStyle = document.createElement('style')
    pageStyle.dataset.readerPage = 'true'
    document.head.appendChild(pageStyle)
  }
  pageStyle.textContent = `@page { size: ${prefs.paper === 'a4' ? 'A4' : 'letter'}; margin: 22mm 20mm; }`
}

// ---- Lifecycle --------------------------------------------------------------------------------

let observer: ResizeObserver | null = null
function observe() {
  observer?.disconnect()
  if (typeof ResizeObserver === 'undefined' || !pagesEl.value) return
  observer = new ResizeObserver(() => { void measure() })
  observer.observe(pagesEl.value)
}

onMounted(() => {
  try {
    Object.assign(prefs, normalizeReadingPrefs(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')))
  } catch {
    Object.assign(prefs, defaultReadingPrefs)
  }
  prefsReady.value = true
  // Lets the print stylesheet hide everything except the document while this view is open.
  document.body.classList.add('reading-active')
  window.addEventListener('keydown', onKey)
  window.addEventListener('scroll', onScroll, { passive: true })
  applyPaper()
  document.fonts?.ready.then(() => { void measure() })
})

onBeforeUnmount(() => {
  observer?.disconnect()
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('scroll', onScroll)
  if (scrollFrame) cancelAnimationFrame(scrollFrame)
  document.body.classList.remove('reading-active')
  pageStyle?.remove()
  pageStyle = null
})

watch(prefs, () => {
  if (prefsReady.value) localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...prefs }))
})
watch(() => prefs.paper, applyPaper)

// Any change that reflows the text (mode, text size, content, scope) means measuring again.
watch([() => prefs.mode, () => prefs.fontStep, () => prefs.scope, doc, prefsReady], async () => {
  await nextTick()
  if (prefs.mode === 'book') {
    observe()
    await measure()
  } else {
    observer?.disconnect()
    updateScrollChapter()
  }
}, { flush: 'post' })

const smaller = () => { prefs.fontStep = Math.max(0, prefs.fontStep - 1) }
const larger = () => { prefs.fontStep = Math.min(READER_FONT_SCALES.length - 1, prefs.fontStep + 1) }
</script>

<template>
  <section
    class="reading-view reader-fullscreen"
    :class="[`reader-theme-${prefs.theme}`, `reader-mode-${prefs.mode}`]"
    :style="{ '--reader-scale': String(scale) }"
    tabindex="-1"
    aria-label="Reading view"
  >
    <header class="reader-toolbar">
      <details class="reader-details">
        <summary>{{ title.trim() ? `Title page · ${title.trim()}` : 'Title page · add a title and author' }}</summary>
        <div class="reader-fields">
          <label>
            <span>Title</span>
            <input v-model="title" type="text" placeholder="Untitled story" autocomplete="off">
          </label>
          <label>
            <span>Author</span>
            <input v-model="author" type="text" placeholder="Optional" autocomplete="off">
          </label>
        </div>
      </details>

      <div class="reader-controls">
        <div class="reader-segmented" role="group" aria-label="Reading mode">
          <button type="button" :aria-pressed="prefs.mode === 'scroll'" :class="{ active: prefs.mode === 'scroll' }" @click="prefs.mode = 'scroll'">Scroll</button>
          <button type="button" :aria-pressed="prefs.mode === 'book'" :class="{ active: prefs.mode === 'book' }" @click="prefs.mode = 'book'">Book</button>
        </div>

        <label class="reader-select">
          <span class="sr-only">What to read</span>
          <select v-model="prefs.scope" aria-label="What to read">
            <option value="all">Whole story</option>
            <option value="current">Current chapter only</option>
          </select>
        </label>

        <div class="reader-segmented" role="group" aria-label="Text size">
          <button type="button" aria-label="Smaller text" :disabled="prefs.fontStep === 0" @click="smaller">A−</button>
          <button type="button" aria-label="Larger text" :disabled="prefs.fontStep === READER_FONT_SCALES.length - 1" @click="larger">A+</button>
        </div>

        <label class="reader-select">
          <span>Theme</span>
          <select v-model="prefs.theme" aria-label="Theme">
            <option value="paper">Paper</option>
            <option value="sepia">Sepia</option>
            <option value="night">Night</option>
          </select>
        </label>

        <label class="reader-select">
          <span>Print size</span>
          <select v-model="prefs.paper" aria-label="Paper size for printing">
            <option value="letter">Letter</option>
            <option value="a4">A4</option>
          </select>
        </label>

        <span v-if="stats" class="reader-stats">{{ stats }}</span>
        <button class="reader-print" type="button" :disabled="!doc.chapters.length" @click="print">Print / Save as PDF</button>
      </div>
    </header>

    <p v-if="!doc.chapters.length" class="reader-empty">
      Nothing to read yet. Write some story text in the Story Generator and it will appear here, laid out like a book.
    </p>

    <template v-else-if="prefs.mode === 'scroll'">
      <div v-if="doc.chapters.length > 1" class="reader-scroll-nav">
        <label class="reader-select">
          <span class="sr-only">Go to chapter</span>
          <select :value="currentChapterId || doc.chapters[0]?.id" aria-label="Go to chapter" @change="jumpToChapter(($event.target as HTMLSelectElement).value)">
            <option v-for="chapter in doc.chapters" :key="chapter.id" :value="chapter.id">{{ chapter.title }}</option>
          </select>
        </label>
      </div>
      <div class="reader-scroll">
        <article class="reader-sheet reader-document" aria-label="Story text">
          <ReaderDocument :doc="doc" />
        </article>
      </div>
    </template>

    <div v-else class="reader-book">
      <div class="reader-frame">
        <div
          ref="pagesEl"
          class="reader-pages reader-document"
          :style="{ columnCount: columnsPerView }"
          aria-label="Story text"
          @pointerdown="onPointerDown"
          @pointerup="onPointerUp"
        >
          <ReaderDocument :doc="doc" />
        </div>
      </div>
      <footer class="reader-book-nav">
        <button type="button" aria-label="Previous page" :disabled="view === 0" @click="previous">‹</button>
        <input
          class="reader-slider"
          type="range"
          min="0"
          :max="Math.max(0, metrics.views - 1)"
          :value="view"
          aria-label="Position in the book"
          @input="showView(Number(($event.target as HTMLInputElement).value), false)"
        >
        <button type="button" aria-label="Next page" :disabled="view >= metrics.views - 1" @click="next">›</button>
        <span class="reader-page-label" role="status">{{ label }} · {{ progress }}</span>
        <label class="reader-select">
          <span class="sr-only">Go to chapter</span>
          <select :value="currentChapterId" aria-label="Go to chapter" @change="jumpToChapter(($event.target as HTMLSelectElement).value)">
            <option value="" disabled>Chapters</option>
            <option v-for="chapter in doc.chapters" :key="chapter.id" :value="chapter.id">{{ chapter.title }}</option>
          </select>
        </label>
      </footer>
    </div>
  </section>
</template>
