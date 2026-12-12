// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeAccounts, vertexModel, vertexModels } from '../src/lib/vertex.ts'

test('Vertex preserves order and edited regions when credentials are updated', () => {
  const a = { project_id: 'p', client_email: 'a@test', private_key: 'old', location: 'us-central1' }
  const b = { ...a, client_email: 'b@test', location: '' }
  const updated = { ...a, location: 'global', private_key: 'new' }
  const result = mergeAccounts([a], [b, updated, b])
  assert.deepEqual(result, [{ ...a, private_key: 'new' }, { ...b, location: 'global' }])
  assert.equal(a.private_key, 'old')
})

test('Vertex model presets and old single-account fallback', () => {
  const s = { vertex_accounts: [], vertex_model: '' }
  assert.equal(vertexModel(s), 'gemini-4-argon')
  assert.ok(vertexModels.includes('gemini-3.8-flash'))
  s.vertex_accounts.push({})
  assert.equal(vertexModel(s), 'gemini-2.5-flash')
  s.vertex_model = ' gemini-3.8-flash '
  assert.equal(vertexModel(s), 'gemini-3.8-flash')
})
