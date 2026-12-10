/** Bright quick-pick row shared by the two date palettes, in rainbow order. */
export const DAY_BRIGHT_COLOR_ROW = [
  '#ff8b8b',
  '#ffb36b',
  '#ffdc3c',
  '#a8ea67',
  '#66d4ff',
  '#a6a4ff',
  '#e3a0ff'
] as const

/**
 * Day-cell top stripe: a bright row followed by 19 theme-neutral mid tones.
 * With clear and custom colors, the compact palette is 7 columns by 4 rows.
 */
export const DAY_COLOR_PALETTE = [
  ...DAY_BRIGHT_COLOR_ROW,
  '#d88585',
  '#d08b69',
  '#c1953d',
  '#a69f34',
  '#88a735',
  '#5fae37',
  '#38b248',
  '#37af77',
  '#37ad9d',
  '#3fa8c2',
  '#6aa1d0',
  '#819bd7',
  '#9395dd',
  '#a68fdc',
  '#bb87d9',
  '#d37cd6',
  '#d77fb9',
  '#d8829c',
  '#989ca3'
] as const
