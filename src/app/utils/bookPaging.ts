// Page arithmetic for the book view. The text flows into CSS columns that run left to right inside
// a fixed-size window, and "turning a page" scrolls that window by exactly one view. A view shows
// `columns` pages side by side (a spread when it is two).

export type BookMetrics = {
  // How far one page turn moves: the window's width plus the gap between columns.
  step: number
  // How many page turns the whole text takes (always at least one).
  views: number
  // How many printed-style pages (columns) the text fills.
  pages: number
  columns: number
}

export function bookMetrics(input: {
  viewportWidth: number
  scrollWidth: number
  gap: number
  columns: number
}): BookMetrics {
  const columns = Math.max(1, Math.floor(input.columns) || 1)
  const viewportWidth = Math.max(1, input.viewportWidth)
  const gap = Math.max(0, input.gap)
  const step = viewportWidth + gap
  const columnWidth = Math.max(1, (viewportWidth - (columns - 1) * gap) / columns)
  // All columns together are `pages * columnWidth + (pages - 1) * gap` wide.
  const pages = Math.max(1, Math.round((Math.max(input.scrollWidth, viewportWidth) + gap) / (columnWidth + gap)))
  return { step, views: Math.max(1, Math.ceil(pages / columns)), pages, columns }
}

export const clampView = (view: number, views: number) => Math.min(Math.max(0, Math.round(view) || 0), Math.max(0, views - 1))

export const scrollLeftForView = (view: number, step: number) => view * step

// Which view an element sits in, from its left offset inside the scrolling window. The extra pixel
// keeps an element that starts exactly on a page boundary on that page despite rounding.
export const viewOfOffset = (offsetLeft: number, step: number) => Math.max(0, Math.floor((offsetLeft + 1) / Math.max(1, step)))

// Keeps the reader at about the same place in the text when a change (font size, window width)
// reflows it into a different number of pages.
export function viewAfterReflow(view: number, oldViews: number, newViews: number): number {
  if (oldViews <= 1 || newViews <= 1) return 0
  return clampView((view / (oldViews - 1)) * (newViews - 1), newViews)
}

// "Page 5 of 36" for one column, "Pages 5–6 of 36" for a spread. The last view may show one page.
export function pageLabel(view: number, metrics: BookMetrics): string {
  const first = view * metrics.columns + 1
  const last = Math.min(metrics.pages, first + metrics.columns - 1)
  return first >= last ? `Page ${first} of ${metrics.pages}` : `Pages ${first}–${last} of ${metrics.pages}`
}

// Scroll mode: which chapter the reader is in. `tops` are the chapters' distances from the top of
// the window, in order; the current chapter is the last one that has reached `line` (a little below
// the top, so a chapter counts as current just before its heading touches the edge).
export function chapterAtScroll(tops: number[], line: number): number {
  let found = 0
  for (let index = 0; index < tops.length; index++) {
    if (tops[index]! <= line) found = index
    else break
  }
  return found
}
