// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId } from 'react'
import type { themes } from '@/lib/themes'

export function ThemeArt({ theme, dark }: { theme: typeof themes[number]; dark: boolean }) {
  const sky = useId()
  const { primary, secondary, accent, dayColor, nightColor } = theme.colors
  const paper = dark ? nightColor : dayColor
  const ink = dark ? dayColor : nightColor
  return <svg viewBox="0 0 100 76" aria-hidden="true">
    <defs>
      <linearGradient id={sky} x2="0" y2="1">
        <stop stopColor={primary} stopOpacity={dark ? .12 : .36} />
        <stop offset=".8" stopColor={paper} stopOpacity="0" />
      </linearGradient>
    </defs>
    <rect width="100" height="76" fill={paper} />
    <rect width="100" height="76" fill={`url(#${sky})`} />
    <circle cx={theme.name === '藤萝' ? 34 : 63} cy="28" r="14" fill={dark ? dayColor : secondary} />
    {theme.name === '杏茶' && <>
      <path fill={primary} opacity=".32" d="M0 37Q22 29 49 43T100 34V76H0Z" />
      <path fill={accent} opacity=".65" d="M0 55Q27 58 58 46T100 42V76H0Z" />
      <path fill={primary} d="M0 42C35 42 58 69 100 58V76H0Z" />
      <path fill="none" stroke={secondary} strokeWidth="1.4" d="M0 51Q24 51 52 67M0 58Q29 59 52 76M0 66Q18 66 35 76" />
    </>}
    {theme.name === '竹影' && <>
      <path fill={primary} opacity=".26" d="M0 45Q24 59 54 53T100 31V76H0Z" />
      <path fill={primary} opacity=".75" d="M0 65Q32 71 62 57T100 48V76H0Z" />
      <path fill="none" stroke={primary} strokeWidth="3.4" d="M20 76L28 0M38 76L32 30" />
      <path fill={dark ? secondary : primary} d="M25 13Q9 13 2 30Q19 24 25 13M25 14Q35 6 47 6Q38 16 25 14M23 36Q39 16 55 20Q39 25 23 36M23 36Q41 32 54 42Q35 42 23 36M23 36Q10 36 0 49Q16 47 23 36M21 56Q9 51 1 56Q10 61 21 56M38 59Q48 44 68 47Q49 53 38 59" />
    </>}
    {theme.name === '晴山' && <>
      <path fill={accent} d="M0 28L20 16L34 35L50 24L72 46L86 31L100 40V76H0Z" opacity=".58" />
      <path fill={primary} d="M0 48L31 21L59 54L77 40L100 59V76H0Z" />
      <path fill={dayColor} d="M16 34L31 21L44 36L31 29L28 34L26 30Z" />
      <path fill={nightColor} opacity=".83" d="M0 49L29 63L50 58L61 61L100 42V76H0Z" />
      <path fill={secondary} d="M21 63H82L53 67L65 70H36L49 67Z" />
    </>}
    {theme.name === '藤萝' && <>
      <path fill={primary} opacity=".36" d="M0 48Q22 37 46 52T100 42V76H0Z" />
      <path fill={primary} d="M0 55Q26 51 48 62T100 53V76H0Z" />
      <path fill="none" stroke={ink} strokeWidth="2.2" d="M100 5Q88 18 52 8L39 0" />
      <path fill={accent} d="M68 10Q54 7 48 18Q59 16 68 10M87 12Q96 15 99 27Q87 19 87 12" />
      {[55, 68, 80].map((x, i) => <g key={x} transform={`translate(${x} ${i ? 12 : 9}) scale(${[.72, 1.17, .93][i]})`}>
        {[0, 1, 2, 3, 4].map(n => <ellipse key={n} cx={n % 2 ? 3 : -1} cy={5 + n * 6} rx={6 - n * .7} ry="4.4"
          fill={n % 2 ? secondary : primary} />)}
      </g>)}
    </>}
    {theme.name === '胭脂' && <>
      <path fill={primary} opacity=".32" d="M0 45Q30 42 53 50T100 36V76H0Z" />
      <path fill={primary} d="M0 63Q28 45 60 62T100 56V76H0Z" />
      <path fill="none" stroke={ink} strokeWidth="2.7" d="M0 57L26 36L38 15M16 45L14 23M26 36L50 33" />
      {[[13, 23], [28, 35], [39, 14], [51, 33]].map(([x, y], i) => <g key={x} transform={`translate(${x} ${y})`}>
        {[0, 72, 144, 216, 288].map(angle => <circle key={angle} cy="-5.5" r="4.6" fill={i % 2 ? primary : '#e77c8e'} transform={`rotate(${angle})`} />)}
        <circle r="2.6" fill={dayColor} />
      </g>)}
    </>}
  </svg>
}
