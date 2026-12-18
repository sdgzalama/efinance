import { faRotateRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { ReactNode } from 'react'
import PageMessage from './PageMessage'

export type ListCardProps = {
  filters?: ReactNode // the search box, the period …
  actions?: ReactNode // the buttons at the end of the filters, e.g. "+ Add Expense"
  api: { data: unknown; error: string | null; loading: boolean; reload: () => void } // what useApi gave
  empty: boolean // the answer has no rows
  hint?: string // shown instead of the list while something has to be filled in first
  note?: ReactNode // small text under the list, e.g. "12 expenses"
  children: ReactNode // the table; only shown when there is something in it
}

// The white card every list and report has: filters with a refresh button, and then either
// the table, "Loading…", "No data found" or an error with "Try again".
function ListCard({ filters, actions, api, empty, hint, note, children }: ListCardProps) {
  let message = ''
  if (hint) message = hint
  else if (api.error) message = api.error
  else if (!api.data) message = 'Loading…'
  else if (empty) message = 'No data found'

  return (
    <div className="card list-card">
      <div className="list-filters">
        {filters}
        <button type="button" className="btn btn-outlined btn-icon" aria-label="Refresh" onClick={api.reload}>
          <FontAwesomeIcon icon={faRotateRight} spin={api.loading && Boolean(api.data)} />
        </button>
        {actions}
      </div>
      {message ? (
        <PageMessage text={message} onRetry={api.error && !hint ? api.reload : undefined} />
      ) : (
        <>
          <div className={api.loading ? 'table-wrap is-loading' : 'table-wrap'}>{children}</div>
          {note && <p className="list-count">{note}</p>}
        </>
      )}
    </div>
  )
}

export default ListCard
