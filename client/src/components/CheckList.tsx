type Props<T extends string | number> = {
  legend: string
  items: { value: T; label: string; disabled?: boolean }[]
  chosen: T[]
  onChange: (chosen: T[]) => void
}

// A heading with check boxes under it: the permissions of a role, the branches of a staff member.
function CheckList<T extends string | number>({ legend, items, chosen, onChange }: Props<T>) {
  return (
    <fieldset className="check-list">
      <legend>{legend}</legend>
      {items.map((item) => (
        <label key={item.value}>
          <input
            type="checkbox"
            checked={chosen.includes(item.value)}
            disabled={item.disabled}
            onChange={(event) =>
              onChange(event.target.checked ? [...chosen, item.value] : chosen.filter((value) => value !== item.value))
            }
          />
          {item.label}
        </label>
      ))}
    </fieldset>
  )
}

export default CheckList
