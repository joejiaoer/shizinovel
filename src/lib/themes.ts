// SPDX-License-Identifier: AGPL-3.0-or-later

import { palette, type ColorName } from './peise.ts'

// Five-color sets from peise.html: a key color, two accents and a light/dark pair.
// The first accent is used under text, so keep it lighter than the key color.
function theme(name: string, primary: ColorName, secondary: ColorName, accent: ColorName,
  day: ColorName, night: ColorName) {
  return { name, colors: {
    primary: palette(primary).ground,
    secondary: palette(secondary).ground,
    accent: palette(accent).ground,
    dayColor: palette(day).ground,
    nightColor: palette(night).ground,
  } }
}

export const themes = [
  theme('杏茶', '檀色', '杏子', '蓝翠竹', '梨花白', '墨色'),
  theme('竹影', '黛绿', '松花绿', '藤萝紫', '月白', '云杉绿'),
  theme('晴山', '霜蓝', '天水碧', '海螺橙', '霜色', '玄青'),
  theme('藤萝', '暮山紫', '霜紫', '霜青', '芡食白', '龙葵紫'),
  theme('胭脂', '胭脂泪', '藕荷', '松霜绿', '淡藤萝紫', '古鼎灰'),
]

export type ThemeColors = typeof themes[number]['colors']
const keys = Object.keys(themes[0].colors) as (keyof ThemeColors)[]

// Match actual values so edits and restored backups never show a stale preset name.
export function currentTheme(colors: ThemeColors) {
  return themes.find(item => keys.every(key => colors[key].toLowerCase() === item.colors[key]))
}

export function customColors(colors?: ThemeColors | null): ThemeColors | null {
  if (!colors || !keys.every(key => /^#[0-9a-f]{6}$/i.test(colors[key]))) return null
  const { primary, secondary, accent, dayColor, nightColor } = colors
  return { primary, secondary, accent, dayColor, nightColor }
}

export function applyTheme(current: ThemeColors & { customTheme: ThemeColors | null }, next: ThemeColors) {
  return { ...next, customTheme: currentTheme(current) ? current.customTheme : customColors(current) }
}
