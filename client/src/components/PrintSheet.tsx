import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { dateText, todayIso } from '../format'

type Props = {
  title: string // "RECEIPT NO 000012"
  branchName?: string
  printedBy: string
  wide?: boolean // many columns: prints on the long side of the paper (landscape)
  onDone: () => void // printed or cancelled: the screen then removes the sheet
  children: ReactNode
}

// Prints something (a receipt, a loan statement, a report). Show it by rendering it: the sheet
// itself is invisible on screen, the browser's print window opens by itself, and there you can
// also choose "Save as PDF". main.css section 15 hides the rest of the app on paper.
function PrintSheet({ title, branchName, printedBy, wide, onDone, children }: Props) {
  useEffect(() => {
    // A short wait lets the sheet appear on the page before the print window takes its picture.
    const timer = setTimeout(() => window.print(), 100)
    window.addEventListener('afterprint', onDone)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('afterprint', onDone)
    }
  }, [onDone])

  // Placed next to the app instead of inside it, so the app can be hidden while this shows.
  return createPortal(
    <div className={wide ? 'print-sheet is-wide' : 'print-sheet'}>
      <header className="print-head">
        <strong>eFinance</strong>
        <span>{branchName}</span>
      </header>
      <h1>{title}</h1>
      {children}
      <footer className="print-foot">
        Printed by {printedBy} on {dateText(todayIso())}
      </footer>
    </div>,
    document.body,
  )
}

// Two columns of "label: value" on paper.
export function PrintFacts({ facts }: { facts: [label: string, value: ReactNode][] }) {
  return (
    <table className="print-facts">
      <tbody>
        {facts.map(([label, value]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td>{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export default PrintSheet
