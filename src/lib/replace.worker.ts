// SPDX-License-Identifier: AGPL-3.0-or-later

import { replaceText } from './replacements'

self.onmessage = ({ data }) => {
  try {
    self.postMessage({ text: replaceText(data.text, data.rules) })
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
