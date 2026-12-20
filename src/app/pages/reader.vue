<script setup lang="ts">
import ReadingView from '~/components/ReadingView.vue'

const { draft } = useStoryWriter()
</script>

<template>
  <main class="reader-page-shell">
    <NuxtLink class="reader-home-link" to="/" aria-label="Back to home">
      <span aria-hidden="true">←</span>
      Home
    </NuxtLink>
    <ReadingView
      v-model:title="draft.storyTitle"
      v-model:author="draft.storyAuthor"
      :chapters="draft.chapters"
      :active-chapter-id="draft.activeChapterId"
    />
  </main>
</template>
