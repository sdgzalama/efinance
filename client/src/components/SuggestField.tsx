import { useId, useState, type KeyboardEvent } from 'react'
import { useApi, useDebounced } from '../hooks'

type Props<T> = {
  label: string
  value: string
  onChange: (value: string) => void // typing
  onPick: (item: T) => void // choosing a line from the list
  path: (search: string) => string // the API address that searches, e.g. /api/borrowers?search=amos
  listKey: string // where the answer keeps its list: 'borrowers' or 'groups'
  itemName: (item: T) => string
  itemDetail: (item: T) => string // the blue text after the name, e.g. the client ID
  emptyText: string // shown when nothing matches
  required?: boolean
  placeholder?: string
  maxLength?: number
}

// A text box that suggests matches while you type, like eFinance's Group Leader, Full Name and
// Group Name boxes. You can pick a line (finger, mouse, or ↑ ↓ Enter) or just keep what you typed;
// the screen decides whether plain text is good enough.
function SuggestField<T extends { id: number }>(props: Props<T>) {
  const { label, value, onChange, onPick, path, listKey, itemName, itemDetail, emptyText } = props
  const id = useId()
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState(-1) // the line picked with the arrow keys; -1 = none

  // Ask the server only while the list is open, and only once typing pauses.
  const search = useDebounced(value.trim(), 250)
  const { data, error, loading } = useApi<Record<string, T[]>>(open ? path(search) : null)
  const items = data?.[listKey] ?? []
  const active = highlight < items.length ? highlight : -1

  function pick(item: T) {
    setOpen(false)
    setHighlight(-1)
    onPick(item)
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setOpen(true)
      setHighlight(Math.min(active + 1, items.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlight(Math.max(active - 1, 0))
    } else if (event.key === 'Enter' && open && items[active]) {
      event.preventDefault() // pick the line instead of sending the form
      pick(items[active])
    } else if (event.key === 'Escape' && open) {
      event.preventDefault() // close only the list, not the pop-up around it
      setOpen(false)
    }
  }

  let status = ''
  if (error) status = error
  else if (items.length === 0) status = loading ? 'Searching…' : emptyText

  return (
    <div className={value === '' ? 'field' : 'field has-value'}>
      <input
        id={id}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
        value={value}
        required={props.required}
        placeholder={props.placeholder}
        maxLength={props.maxLength}
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(event) => {
          onChange(event.target.value)
          setHighlight(-1)
          setOpen(true)
        }}
        onKeyDown={handleKey}
      />
      <label htmlFor={id}>
        {label}
        {props.required && <span className="field-star"> *</span>}
      </label>

      {open && (
        // preventDefault keeps the focus in the box, so the list doesn't close before the click lands.
        <div className="search-results suggest-list" onMouseDown={(event) => event.preventDefault()}>
          {status && <p className="search-status">{status}</p>}
          <ul id={`${id}-list`} role="listbox" aria-label={label} className={loading ? 'is-loading' : undefined}>
            {items.map((item, index) => (
              <li
                key={item.id}
                id={`${id}-${index}`}
                role="option"
                aria-selected={index === active}
                className={index === active ? 'search-result is-active' : 'search-result'}
                onClick={() => pick(item)}
              >
                <span className="search-result-name">{itemName(item)}</span>
                <span className="search-result-id">({itemDetail(item)})</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

export default SuggestField
