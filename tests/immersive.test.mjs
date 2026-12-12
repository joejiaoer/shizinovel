// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict'
import test from 'node:test'
import { ROLE_META, settingsRoles } from '../src/lib/types.ts'

test('immersive settings hide only the editor and keep the full role definitions intact', () => {
  const normal = settingsRoles(false).map(role => role.key)
  assert.ok(normal.includes('editor'))
  assert.ok(!normal.includes('tts'))
  assert.deepEqual(settingsRoles(true).map(role => role.key), normal.filter(key => key !== 'editor'))
  assert.deepEqual(settingsRoles(false).map(role => role.key), normal)
  assert.ok(ROLE_META.some(role => role.key === 'editor'))
})
