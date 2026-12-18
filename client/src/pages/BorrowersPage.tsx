import { faCircleUser, faPlus, faRotateRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import Breadcrumb from '../components/Breadcrumb'
import { SelectField, TextField } from '../components/Field'
import PageMessage from '../components/PageMessage'
import { dateText } from '../format'
import { useApi, useDebounced } from '../hooks'
import { can } from '../permissions'
import type { Borrower, User } from '../types'

// How many borrowers are loaded at first, and how many more "Load more" adds.
const PAGE_SIZE = 50
const MAX_ROWS = 500 // the server's limit

const STATUSES = [
  { value: 'active', label: 'Active' }, // has active loans
  { value: 'inactive', label: 'Inactive' }, // has none
]

// Remembers cards or table, so the list opens the way you left it.
const VIEW_KEY = 'efinance.borrowersView'

// All borrowers, A→Z, as eFinance shows them: one white card per borrower (Borrower ID,
// name, phone, who registered them, how many active loans) with MORE DETAILS underneath.
// "Change view" switches to a compact table instead. Search and Status narrow the list.
function BorrowersPage({ user }: { user: User }) {
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('') // '' = (Any)
  const [view, setView] = useState(() => (localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'cards'))
  const settledSearch = useDebounced(search.trim(), 300)

  // "Load more" raises the limit; a new search or status starts again from the first page.
  const filterKey = `${settledSearch}|${status}`
  const [more, setMore] = useState({ filterKey, limit: PAGE_SIZE })
  const limit = more.filterKey === filterKey ? more.limit : PAGE_SIZE

  const query = new URLSearchParams({ search: settledSearch, status, limit: String(limit) })
  const { data, error, loading, reload } = useApi<{ borrowers: Borrower[] }>(`/api/borrowers?${query.toString()}`)
  const borrowers = data?.borrowers ?? []
  const canLoadMore = borrowers.length === limit && limit < MAX_ROWS

  function changeView() {
    const next = view === 'cards' ? 'table' : 'cards'
    setView(next)
    localStorage.setItem(VIEW_KEY, next)
  }

  let message = ''
  if (error) message = error
  else if (!data) message = 'Loading…'
  else if (borrowers.length === 0) message = settledSearch || status ? 'No borrowers match your search' : 'No borrowers yet'

  return (
    <div className="page-band">
      <div className="page-container">
        <Breadcrumb title="Borrowers" />

        {/* Search | Status | [change view][refresh][add], straight on the cyan band as in eFinance. */}
        <div className="borrower-toolbar">
          <TextField
            label="Search borrower"
            type="search"
            floating
            value={search}
            onChange={setSearch}
            className="borrower-toolbar-search"
          />
          <SelectField
            label="Status"
            placeholder="(Any)"
            options={STATUSES}
            value={status}
            onChange={setStatus}
            className="borrower-toolbar-status"
          />
          <div className="btn-group" role="group" aria-label="List tools">
            <button
              type="button"
              className="btn btn-outlined btn-icon"
              aria-label={view === 'cards' ? 'Change view: show as a table' : 'Change view: show as cards'}
              title="Change view"
              onClick={changeView}
            >
              <LinesIcon />
            </button>
            <button type="button" className="btn btn-outlined btn-icon" aria-label="Refresh" title="Refresh" onClick={reload}>
              <FontAwesomeIcon icon={faRotateRight} spin={loading && Boolean(data)} />
            </button>
            {can(user, 'borrowers.save') && (
              <Link to="/borrowers/new" className="btn btn-outlined btn-icon" aria-label="Add borrower" title="Add borrower">
                <FontAwesomeIcon icon={faPlus} />
              </Link>
            )}
          </div>
        </div>

        {message ? (
          <div className="card">
            <PageMessage text={message} onRetry={error ? reload : undefined} />
          </div>
        ) : view === 'cards' ? (
          <ul className={loading ? 'borrower-cards is-loading' : 'borrower-cards'}>
            {borrowers.map((borrower) => (
              <li key={borrower.id} className="card borrower-card">
                <div className="borrower-card-main">
                  <FontAwesomeIcon icon={faCircleUser} className="borrower-card-avatar" aria-hidden />
                  <div className="borrower-card-text">
                    <p className="borrower-card-id">Borrower ID: {borrower.clientId}</p>
                    <h2 className="borrower-card-name">{borrower.fullName}</h2>
                    <p className="borrower-card-meta">
                      <span>
                        Phone:{' '}
                        {borrower.phone ? (
                          // Tapping the number on a phone starts a call.
                          <a href={`tel:${borrower.phone}`}>{borrower.phone}</a>
                        ) : (
                          <strong>—</strong>
                        )}
                      </span>
                      <span>
                        Registered by: <strong>{borrower.registeredBy}</strong>
                      </span>
                      <span>
                        Active Loan(s): <strong>{borrower.activeLoans}</strong>
                      </span>
                    </p>
                  </div>
                </div>
                <div className="borrower-card-footer">
                  <Link
                    to={`/borrowers/${borrower.id}`}
                    className="borrower-card-more"
                    aria-label={`More details about ${borrower.fullName}`}
                  >
                    More details
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="card list-card">
            <div className={loading ? 'table-wrap is-loading' : 'table-wrap'}>
              <table className="data-table is-clickable">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Client ID</th>
                    <th>Full Name</th>
                    <th>Phone</th>
                    <th>Occupation</th>
                    <th>Registered</th>
                    <th>Registered by</th>
                    <th className="is-center">Active Loan(s)</th>
                  </tr>
                </thead>
                <tbody>
                  {borrowers.map((borrower, index) => (
                    <tr key={borrower.id} onClick={() => navigate(`/borrowers/${borrower.id}`)}>
                      <td>{index + 1}</td>
                      <td className="is-blue">{borrower.clientId}</td>
                      <td>
                        {/* A real link too, so the keyboard and screen readers can open it.
                            stopPropagation: the row's own click must not open the page a second time. */}
                        <Link to={`/borrowers/${borrower.id}`} onClick={(event) => event.stopPropagation()}>
                          {borrower.fullName}
                        </Link>
                      </td>
                      <td>{borrower.phone}</td>
                      <td>{borrower.occupation}</td>
                      <td>{dateText(borrower.registrationDate)}</td>
                      <td>{borrower.registeredBy}</td>
                      <td className="is-center">{borrower.activeLoans}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {borrowers.length > 0 && (
          <div className="list-more">
            <p className="list-count">
              {borrowers.length} borrower{borrowers.length === 1 ? '' : 's'}
            </p>
            {canLoadMore && (
              <button
                type="button"
                className="btn btn-plain"
                disabled={loading}
                onClick={() => setMore({ filterKey, limit: Math.min(limit + PAGE_SIZE, MAX_ROWS) })}
              >
                {loading ? 'Loading…' : 'Load more'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// eFinance's icon for "Change view": three lines getting shorter (a Material Design icon;
// Font Awesome's free set has nothing like it).
function LinesIcon() {
  return (
    <svg className="lines-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M10 18h4v-2h-4v2zM3 6v2h18V6H3zm3 7h12v-2H6v2z" />
    </svg>
  )
}

export default BorrowersPage
