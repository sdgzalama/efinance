import { faPeopleGroup, faPlus, faRotateRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState } from 'react'
import { Link } from 'react-router'
import Breadcrumb from '../components/Breadcrumb'
import { TextField } from '../components/Field'
import PageMessage from '../components/PageMessage'
import { money } from '../format'
import { useApi, useDebounced } from '../hooks'
import { can } from '../permissions'
import type { Group, User } from '../types'

// How many groups are loaded at first, and how many more "Load more" adds.
const PAGE_SIZE = 50
const MAX_ROWS = 500 // the server's limit

// eFinance's Groups screen (#/grouploans): one card per group of the branch in the top bar,
// newest first. The cards and the toolbar share their styles with the Borrowers list.
function GroupsPage({ user, branchId }: { user: User; branchId: number | null }) {
  const [search, setSearch] = useState('')
  const settledSearch = useDebounced(search.trim(), 300)

  // "Load more" raises the limit; a new search or branch starts again from the first page.
  const filterKey = `${settledSearch}|${branchId}`
  const [more, setMore] = useState({ filterKey, limit: PAGE_SIZE })
  const limit = more.filterKey === filterKey ? more.limit : PAGE_SIZE

  const query = new URLSearchParams({ branchId: String(branchId), search: settledSearch, limit: String(limit) })
  // Wait for the branch (top bar) before asking.
  const { data, error, loading, reload } = useApi<{ groups: Group[] }>(
    branchId === null ? null : `/api/groups?${query.toString()}`,
  )
  const groups = data?.groups ?? []
  const canLoadMore = groups.length === limit && limit < MAX_ROWS

  let message = ''
  if (error) message = error
  else if (!data) message = 'Loading…'
  else if (groups.length === 0) message = settledSearch ? 'No groups match your search' : 'No groups yet'

  return (
    <div className="page-band">
      <div className="page-container">
        <Breadcrumb title="Groups" />

        <div className="borrower-toolbar">
          <TextField
            label="Search group"
            type="search"
            floating
            value={search}
            onChange={setSearch}
            className="borrower-toolbar-search"
          />
          <div className="btn-group" role="group" aria-label="List tools">
            <button type="button" className="btn btn-outlined btn-icon" aria-label="Refresh" title="Refresh" onClick={reload}>
              <FontAwesomeIcon icon={faRotateRight} spin={loading && Boolean(data)} />
            </button>
            {can(user, 'borrowers.save') && (
              <Link to="/grouploans/new" className="btn btn-outlined btn-icon" aria-label="Add group" title="Add group">
                <FontAwesomeIcon icon={faPlus} />
              </Link>
            )}
          </div>
        </div>

        {message ? (
          <div className="card">
            <PageMessage text={message} onRetry={error ? reload : undefined} />
          </div>
        ) : (
          <ul className={loading ? 'borrower-cards is-loading' : 'borrower-cards'}>
            {groups.map((group) => (
              <li key={group.id} className="card borrower-card">
                <div className="borrower-card-main">
                  <FontAwesomeIcon icon={faPeopleGroup} className="borrower-card-avatar" aria-hidden />
                  <div className="borrower-card-text">
                    <p className="borrower-card-id">Group ID: {group.groupNumber}</p>
                    <h2 className="borrower-card-name">{group.name}</h2>
                    <p className="borrower-card-meta">
                      {group.phone && (
                        <span>
                          Phone: <a href={`tel:${group.phone}`}>{group.phone}</a>
                        </span>
                      )}
                      <span>
                        Group Leader: <strong>{group.leaderName}</strong>
                      </span>
                      {group.address && (
                        <span>
                          Address: <strong>{group.address}</strong>
                        </span>
                      )}
                      <span>
                        Registered by: <strong>{group.registeredBy}</strong>
                      </span>
                      <span>
                        Active Members: <strong>{group.activeMembers}</strong>
                      </span>
                      <span>
                        Group Loan Amount: <strong>{money(group.loanAmount)}</strong>
                      </span>
                    </p>
                  </div>
                </div>
                <div className="borrower-card-footer">
                  <Link
                    to={`/grouploans/${group.id}`}
                    className="borrower-card-more"
                    aria-label={`More details about ${group.name}`}
                  >
                    More details
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}

        {groups.length > 0 && (
          <div className="list-more">
            <p className="list-count">
              {groups.length} group{groups.length === 1 ? '' : 's'}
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

export default GroupsPage
