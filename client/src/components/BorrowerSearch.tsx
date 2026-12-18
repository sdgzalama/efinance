import { faCaretDown, faCircleUser } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router'
import { useApi, useDebounced } from '../hooks'
import type { Borrower } from '../types'

// How many matches the drop-down shows.
const MAX_RESULTS = 20

// "Search for all borrowers" in the top bar, like eFinance: tap it and a list of borrowers drops
// down (A→Z); type part of a name, phone number or client ID to narrow it; pick one to open
// their profile. Works with a finger, a mouse, or the keyboard (↑ ↓ Enter Esc).
function BorrowerSearch() {
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState(-1) // the row picked with the arrow keys; -1 = none
  const boxRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listId = useId()

  // Ask the server only while the list is open, and only once typing pauses.
  const search = useDebounced(text.trim(), 250)
  const path = open ? `/api/borrowers?limit=${MAX_RESULTS}&search=${encodeURIComponent(search)}` : null
  const { data, error, loading } = useApi<{ borrowers: Borrower[] }>(path)
  const results = data?.borrowers ?? []
  const active = highlight < results.length ? highlight : -1

  // Close the list when the user taps anywhere outside the search box.
  useEffect(() => {
    if (!open) return
    const closeIfOutside = (event: PointerEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeIfOutside)
    return () => document.removeEventListener('pointerdown', closeIfOutside)
  }, [open])

  function openProfile(borrower: Borrower) {
    setOpen(false)
    setText('')
    setHighlight(-1)
    inputRef.current?.blur() // hides the phone keyboard
    navigate(`/borrowers/${borrower.id}`)
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setOpen(true)
      setHighlight(Math.min(active + 1, results.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlight(Math.max(active - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const chosen = results[active] ?? (results.length === 1 ? results[0] : undefined)
      if (chosen) openProfile(chosen)
    } else if (event.key === 'Escape') {
      setOpen(false)
    }
  }

  let status = ''
  if (error) status = error
  else if (results.length === 0) status = loading ? 'Searching…' : 'No borrowers found'

  return (
    <div className={open ? 'app-search is-open' : 'app-search'} ref={boxRef} role="search">
      <label className="app-search-label" htmlFor={`${listId}-input`}>
        Search for all borrowers
      </label>
      <input
        id={`${listId}-input`}
        ref={inputRef}
        type="search"
        placeholder="Search for all borrowers"
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        value={text}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={(event) => {
          setText(event.target.value)
          setHighlight(-1)
          setOpen(true)
        }}
        onKeyDown={handleKey}
      />
      <FontAwesomeIcon icon={faCaretDown} className="app-search-caret" />

      {open && (
        <div className="search-results">
          {status && <p className="search-status">{status}</p>}
          <ul id={listId} role="listbox" aria-label="Borrowers" className={loading ? 'is-loading' : undefined}>
            {results.map((borrower, index) => (
              <li
                key={borrower.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                className={index === active ? 'search-result is-active' : 'search-result'}
                // preventDefault keeps the focus in the box, so the list doesn't close before the click lands.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => openProfile(borrower)}
              >
                <FontAwesomeIcon icon={faCircleUser} className="search-result-icon" />
                <span className="search-result-name">{borrower.fullName}</span>
                <span className="search-result-id">({borrower.clientId})</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

export default BorrowerSearch
