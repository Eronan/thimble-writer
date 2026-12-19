<script setup lang="ts">
import type { ReadingDocument } from '~/utils/readingDocument'

// The story as a book shows it: an optional title page, then chapters with headings, indented
// paragraphs and scene breaks. Both reading modes (and print) render this same markup.
defineProps<{ doc: ReadingDocument }>()
</script>

<template>
  <header v-if="doc.title || doc.author" class="reader-title-page">
    <h1 v-if="doc.title" class="reader-book-title">{{ doc.title }}</h1>
    <p v-if="doc.author" class="reader-book-author">{{ doc.author }}</p>
  </header>
  <section
    v-for="chapter in doc.chapters"
    :id="`reader-chapter-${chapter.id}`"
    :key="chapter.id"
    class="reader-chapter"
    :data-chapter-id="chapter.id"
  >
    <header class="reader-chapter-heading">
      <p v-if="chapter.kicker" class="reader-kicker">{{ chapter.kicker }}</p>
      <h2 class="reader-chapter-title">{{ chapter.title }}</h2>
    </header>
    <template v-for="(block, index) in chapter.blocks" :key="index">
      <hr v-if="block.kind === 'break'" class="reader-break">
      <p v-else class="reader-paragraph" :class="{ 'reader-first': block.first }">{{ block.text }}</p>
    </template>
  </section>
</template>
