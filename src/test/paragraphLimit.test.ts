import assert from 'node:assert/strict'
import test from 'node:test'
import {
  countParagraphs,
  limitParagraphs,
  MAX_PARAGRAPHS_TO_WRITE,
  normalizeParagraphCount,
} from '../app/utils/paragraphLimit.ts'

test('the paragraph count is a small whole number, and 0 means automatic', () => {
  assert.equal(normalizeParagraphCount(3), 3)
  assert.equal(normalizeParagraphCount(2.9), 2)
  assert.equal(normalizeParagraphCount(0), 0)
  assert.equal(normalizeParagraphCount(-4), 0)
  assert.equal(normalizeParagraphCount(99), MAX_PARAGRAPHS_TO_WRITE)
  for (const junk of ['3', null, undefined, Number.NaN, Infinity, {}]) assert.equal(normalizeParagraphCount(junk), 0)
})

test('paragraphs are lines of text; blank and whitespace-only lines are spacing', () => {
  assert.equal(countParagraphs(''), 0)
  assert.equal(countParagraphs('One.'), 1)
  assert.equal(countParagraphs('One.\nTwo.\n\n\nThree.'), 3)
  assert.equal(countParagraphs('\n  \n One.\r\n \r\nTwo.\r\n'), 2)
})

test('automatic mode never changes or stops anything', () => {
  const text = 'One.\nTwo.\nThree.\nFour.\n'
  assert.deepEqual(limitParagraphs(text, 0), { text, reached: false })
  assert.deepEqual(limitParagraphs(text, Number.NaN), { text, reached: false })
})

test('fewer paragraphs than wanted keeps going', () => {
  assert.deepEqual(limitParagraphs('One.\nTwo.\n', 3), { text: 'One.\nTwo.\n', reached: false })
  assert.deepEqual(limitParagraphs('', 2), { text: '', reached: false })
})

test('the last paragraph is not cut while it is still being written', () => {
  // exactly the wanted count, but nothing after the final paragraph yet
  assert.deepEqual(limitParagraphs('One.\nTwo and a half', 2), { text: 'One.\nTwo and a half', reached: false })
  assert.deepEqual(limitParagraphs('One.', 1), { text: 'One.', reached: false })
})

test('a finished last paragraph (a line break follows) stops generation and ends with one newline', () => {
  assert.deepEqual(limitParagraphs('One.\nTwo.\n', 2), { text: 'One.\nTwo.\n', reached: true })
  assert.deepEqual(limitParagraphs('One.\n\nTwo.\n\n\n', 2), { text: 'One.\n\nTwo.\n', reached: true })
  assert.deepEqual(limitParagraphs('One.\r\nTwo.\r\n', 2), { text: 'One.\r\nTwo.\n', reached: true })
})

test('text past the limit is discarded, whether or not the next paragraph is finished', () => {
  assert.deepEqual(limitParagraphs('One.\nTwo.\nThr', 2), { text: 'One.\nTwo.\n', reached: true })
  assert.deepEqual(limitParagraphs('One.\nTwo.\nThree.\nFour.\n', 2), { text: 'One.\nTwo.\n', reached: true })
  assert.deepEqual(limitParagraphs('One.\n\n\nTwo.\n\n  Three starts', 2), { text: 'One.\n\n\nTwo.\n', reached: true })
})

test('leading line breaks and spaces before the first paragraph are kept', () => {
  assert.deepEqual(limitParagraphs('\n\nOne.\nTwo.\n', 1), { text: '\n\nOne.\n', reached: true })
})

test('streamed one character at a time, it stops at the first moment the limit is met', () => {
  const full = 'First paragraph here.\nSecond one follows.\nThird should never appear.\nFourth.\n'
  let generated = ''
  let stoppedAfter = -1
  for (const [index, char] of [...full].entries()) {
    generated += char
    const limited = limitParagraphs(generated, 2)
    if (limited.reached) {
      generated = limited.text
      stoppedAfter = index
      break
    }
  }
  assert.equal(generated, 'First paragraph here.\nSecond one follows.\n')
  // it stops on the newline that ends paragraph two, before any of paragraph three arrives
  assert.equal(full[stoppedAfter], '\n')
  assert.ok(!generated.includes('Third'))
  assert.equal(stoppedAfter, 'First paragraph here.\nSecond one follows.\n'.length - 1)
})

test('streamed in uneven chunks, the result matches streaming by character', () => {
  const full = 'Alpha one.\n\nBravo two.\nCharlie three.\nDelta.\n'
  const run = (chunks: string[]) => {
    let generated = ''
    for (const chunk of chunks) {
      generated += chunk
      const limited = limitParagraphs(generated, 3)
      if (limited.reached) return limited.text
    }
    return generated
  }
  const byChar = run([...full])
  const byChunk = run(['Alp', 'ha one.\n\nBra', 'vo two.\nChar', 'lie three.\nDel', 'ta.\n'])
  assert.equal(byChar, 'Alpha one.\n\nBravo two.\nCharlie three.\n')
  assert.equal(byChunk, byChar)
})

test('limiting twice changes nothing', () => {
  const once = limitParagraphs('One.\nTwo.\nThree.\n', 2)
  assert.deepEqual(limitParagraphs(once.text, 2), once)
})
