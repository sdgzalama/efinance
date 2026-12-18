// "Excel": saves a table as a .csv file, which Excel and Google Sheets open directly.
// The first row holds the column names. Numbers stay numbers, so Excel can add them up.
export function downloadCsv(name: string, rows: (string | number | null)[][]) {
  const cell = (value: string | number | null) => {
    if (typeof value === 'number') return String(value)
    let text = value ?? ''
    // A phone number, loan number or "1/4" is text, but Excel would turn 0712… into 712… and 1/4
    // into a date. Written as ="0712…" it stays exactly as it is.
    if (/^(\+?\d+|\d+\/\d+)$/.test(text)) return `"=""${text}"""`
    // Excel would run a text that starts with one of these as a formula; ' makes it plain text.
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  // The invisible first character tells Excel that the file is UTF-8 (so é and → stay right).
  const content = '﻿' + rows.map((row) => row.map(cell).join(',')).join('\r\n')
  const address = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = address
  link.download = `${name.replace(/[^\w-]+/g, '-')}.csv`
  link.click()
  setTimeout(() => URL.revokeObjectURL(address), 1000)
}
