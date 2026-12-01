import assert from 'node:assert/strict'
import test from 'node:test'
import { isFirstPerson, narratorHint, narratorReference, resolveNarrator } from '../app/utils/narrator.ts'

const filler = 'the corridor stretched on into the dark while water dripped from the ceiling and the air smelled of rust and old smoke '
const firstPerson = `I pushed the door open and stepped inside. ${filler.repeat(3)}My hands shook as I reached for the lamp. ${filler.repeat(2)}I didn't know what I would find.`
const thirdPerson = `Mara pushed the door open and stepped inside. ${filler.repeat(3)}Her hands shook as she reached for the lamp. ${filler.repeat(2)}She didn't know what she would find.`

test('first person is recognised from the narration', () => {
  assert.equal(isFirstPerson(firstPerson), true)
  assert.equal(isFirstPerson(thirdPerson), false)
})

test('"I" inside dialogue does not make a third-person story first person', () => {
  const dialogue = `${thirdPerson} "I told you I would come," Tom said. "I think my plan is fine, and I know I can do it." “I am sure,” she said. ${filler}`
  assert.equal(isFirstPerson(dialogue), false)
})

test('a passage too short to judge is not first person', () => {
  assert.equal(isFirstPerson('I opened the door. I looked around.'), false)
  assert.equal(isFirstPerson(''), false)
})

test('curly apostrophes and contractions count', () => {
  const text = `${filler.repeat(4)}I’m tired. I’ve been walking. I’ll rest. I’d like that. I’m sure. ${filler.repeat(2)}`
  assert.equal(isFirstPerson(text), true)
})

test('the narrator is the character typed as narrator, else the single protagonist', () => {
  assert.equal(resolveNarrator([{ name: 'Mara', characterType: 'Protagonist' }, { name: 'Tom', characterType: 'Narrator' }]), 'Tom')
  assert.equal(resolveNarrator([{ name: 'Mara', characterType: 'protagonist' }, { name: 'Tom', characterType: 'side character' }]), 'Mara')
  assert.equal(resolveNarrator([{ name: 'Mara', characterType: 'Main character' }]), 'Mara')
  assert.equal(resolveNarrator([{ name: 'Mara', characterType: 'POV character' }]), 'Mara')
})

test('ambiguous or missing narrators are reported as unknown rather than guessed', () => {
  assert.equal(resolveNarrator([{ name: 'A', characterType: 'protagonist' }, { name: 'B', characterType: 'protagonist' }]), null)
  assert.equal(resolveNarrator([{ name: 'A', characterType: 'narrator' }, { name: 'B', characterType: 'narrator' }, { name: 'C', characterType: 'protagonist' }]), null)
  assert.equal(resolveNarrator([{ name: 'A', characterType: 'side character' }]), null)
  assert.equal(resolveNarrator([{ name: '  ', characterType: 'protagonist' }]), null)
  assert.equal(resolveNarrator([]), null)
})

test('the reference line names the narrator, and unresolved first person is flagged', () => {
  const named = narratorReference(firstPerson, [{ name: 'Mara Voss', characterType: 'Protagonist' }])
  assert.equal(named.unresolved, false)
  assert.match(named.line, /^Narrator: this is told in first person by Mara Voss\./)
  assert.match(named.line, /Refer to "I" as Mara Voss; never write "the narrator"\./)
  const unknown = narratorReference(firstPerson, [{ name: 'Mara', characterType: 'side character' }])
  assert.deepEqual(unknown, { line: '', unresolved: true })
  assert.deepEqual(narratorReference(thirdPerson, [{ name: 'Mara', characterType: 'Protagonist' }]), { line: '', unresolved: false })
  assert.match(narratorHint, /Narrator/)
})
