import assert from 'node:assert/strict'
import { test } from 'node:test'

import { currentModels, inOrder } from '../../hooks/alert.ts'

const list = (...models: [id: string, section?: string][]) => ({
  model_selector_config: [{ id: 'cc', models: models.map(([id, section = 'main']) => ({ id, section })) }],
})

test('the current model of each class, as /model lists them, in the order they are tested', () => {
  assert.deepEqual(
    currentModels(
      list(['claude-sonnet-5-6'], ['claude-haiku-5-5'], ['claude-fable-5-2'], ['claude-opus-5-6'], ['claude-opus-5-5', 'overflow'], ['claude-fable-5-1', 'overflow']),
    ),
    ['claude-opus-5-6', 'claude-fable-5-2', 'claude-sonnet-5-6'],
  )
})

test('a class that is only listed further down, twice or not at all', () => {
  assert.deepEqual(currentModels(list(['claude-opus-5-5', 'overflow'], ['claude-opus-6'], ['claude-opus-5-6'])), ['claude-opus-6'])
  assert.deepEqual(currentModels(list(['claude-sonnet-5-5', 'overflow'], ['claude-sonnet-5', 'overflow'])), ['claude-sonnet-5-5'])
})

test('an answer that is not such a list gives no models', () => {
  for (const odd of [null, {}, [], 'x', { model_selector_config: 'x' }, { model_selector_config: [{ models: [null, { id: 7 }, { id: '<b>' }] }] }])
    assert.deepEqual(currentModels(odd), [])
})

test('the selected model takes its place in the order, before others of its class', () => {
  assert.deepEqual(inOrder(['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-fable-5-2']), ['claude-opus-5-6', 'claude-fable-5-2', 'claude-sonnet-5-6'])
  assert.deepEqual(inOrder(['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-5', 'claude-opus-5-6']), [
    'claude-opus-5-5', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5',
  ])
})
