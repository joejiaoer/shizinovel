// SPDX-License-Identifier: AGPL-3.0-or-later
// Node 22.18+  node --test tests/avatar.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import { avatarPath, avatarPresets, formulaLimit, resolveAvatar, sameAvatar } from '../src/lib/avatar.ts'

function checkSymmetry(formula) {
  const path = avatarPath(formula)
  assert.ok(path, formula)
  for (const part of path.split('Z').filter(Boolean)) {
    const coords = part.slice(1).split(/[ ,]/).map(Number)
    const half = coords.length / 2
    assert.ok(half > 0 && half % 2 === 0)
    for (let i = 0; i < half; i++) {
      assert.ok(Math.abs(coords[i]) <= 42)
      assert.equal(coords[i] + coords[i + half], 0)
    }
  }
}

test('all contours are centered, including non-periodic input', () => {
  for (const { formula } of avatarPresets) checkSymmetry(formula)
  checkSymmetry('r = t + 1 | min(0.5, abs(sin(θ)))')
  assert.equal(avatarPath('r=sin(4*θ+π/2)'), avatarPath('cos(4*t)'))
  assert.equal(avatarPath('2^3^2+cos(t)'), avatarPath('512+cos(t)'))
  assert.equal(avatarPath('-2^2+cos(t)'), avatarPath('-4+cos(t)'))
})

test('old IDs, random reader seeds and saved patterns render consistently', () => {
  for (let i = 0; i < 9; i++) assert.ok(sameAvatar(i, avatarPresets[i]))
  const formulas = new Set()
  for (let i = 1; i <= 256; i++) {
    const seed = Math.imul(i, 2654435761) >>> 0
    const pattern = resolveAvatar(seed)
    assert.ok(avatarPath(pattern.formula))
    assert.ok(sameAvatar(seed, JSON.parse(JSON.stringify(pattern))))
    formulas.add(pattern.formula)
  }
  assert.ok(formulas.size > 50)
})

test('rejects unsafe, malformed, non-finite and empty formulas', () => {
  for (const formula of ['', 't+', '2t', '0', 'cos(4*t', '1/0', 'sqrt(-1)', 'min(2)',
    '1|1', '1|', '1|2|3', '1'.repeat(formulaLimit + 1), 'constructor(1)', 'Math.sin(t)', 'alert(1)']) {
    assert.equal(avatarPath(formula), undefined, formula)
  }
  assert.equal(resolveAvatar({ ...avatarPresets[1], ink: 'url(x)' }), avatarPresets[0])
})
