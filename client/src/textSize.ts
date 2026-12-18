// Text size: each person picks it on their own device, under their name at the top right.
// The choice is kept in this browser (not in the database), so a shared office computer and a
// personal phone can each have their own size.
// The whole page is scaled with CSS zoom, like the browser's own zoom, so the text, the boxes
// and the buttons grow together and nothing gets squeezed.

export type TextSize = 'normal' | 'large' | 'larger'

export const TEXT_SIZES: { value: TextSize; label: string; zoom: number }[] = [
  { value: 'normal', label: 'Normal', zoom: 1 },
  { value: 'large', label: 'Large', zoom: 1.15 },
  { value: 'larger', label: 'Larger', zoom: 1.3 },
]

const TEXT_SIZE_KEY = 'efinance.textSize'

// Until someone chooses, computer screens (1200px wide or more) start at Large and phones at Normal.
export function savedTextSize(): TextSize {
  const saved = localStorage.getItem(TEXT_SIZE_KEY)
  const known = TEXT_SIZES.find((size) => size.value === saved)
  if (known) return known.value
  return window.matchMedia('(min-width: 1200px)').matches ? 'large' : 'normal'
}

// remember: true when the person chose it (then it stays the same on the next visit).
export function applyTextSize(size: TextSize, remember = false) {
  const zoom = TEXT_SIZES.find((choice) => choice.value === size)?.zoom ?? 1
  document.documentElement.style.zoom = zoom === 1 ? '' : String(zoom)
  // main.css divides window heights (100svh and the like) by this, so the page still fits the window.
  document.documentElement.style.setProperty('--zoom', String(zoom))
  if (remember) localStorage.setItem(TEXT_SIZE_KEY, size)
}
