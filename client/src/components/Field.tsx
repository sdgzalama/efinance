import { useId, type HTMLAttributes } from 'react'

// eFinance's form boxes: a thin rounded outline with the label sitting on the top line.
//
// Two label styles, both from eFinance:
// - normal:   the label always sits on the line and grey example text shows inside the box
//             (Personal Info).
// - floating: the label sits inside the empty box and moves up onto the line when you tap the
//             box or once it has a value (Guarantors, Collaterals, Payment Method).

type Common = {
  label: string
  value: string
  onChange: (value: string) => void
  required?: boolean // adds the red * after the label
  floating?: boolean
  className?: string // extra class, e.g. to set the width in a row
}

function fieldClass({ value, floating, className }: Pick<Common, 'value' | 'floating' | 'className'>) {
  let name = 'field'
  if (floating) name += ' is-floating'
  if (value !== '') name += ' has-value'
  if (className) name += ` ${className}`
  return name
}

function Label({ htmlFor, label, required }: { htmlFor: string; label: string; required?: boolean }) {
  return (
    <label htmlFor={htmlFor}>
      {label}
      {required && <span className="field-star"> *</span>}
    </label>
  )
}

type TextFieldProps = Common & {
  type?: 'text' | 'tel' | 'date' | 'search'
  min?: string // for dates: the earliest day that can be picked ("YYYY-MM-DD")
  placeholder?: string // grey example text (normal style only)
  inputMode?: HTMLAttributes<HTMLInputElement>['inputMode'] // which phone keyboard opens
  maxLength?: number
}

export function TextField(props: TextFieldProps) {
  const id = useId()
  const { label, value, onChange, required, floating, type = 'text', placeholder, inputMode, maxLength, min } = props
  return (
    <div className={fieldClass(props)}>
      <input
        id={id}
        type={type}
        min={min}
        value={value}
        placeholder={floating ? undefined : placeholder}
        inputMode={inputMode}
        maxLength={maxLength}
        required={required}
        autoComplete="off" // stops the browser offering your own address or phone here
        onChange={(event) => onChange(event.target.value)}
      />
      <Label htmlFor={id} label={label} required={required} />
    </div>
  )
}

// A choice in a drop-down. Plain text when what is shown is also what is saved ('Male');
// { value, label } when they differ (a loan officer: saved as id "1", shown as "Administrator").
export type Choice = string | { value: string; label: string }

type SelectFieldProps = Common & {
  options: readonly Choice[]
  placeholder?: string // shown while nothing is chosen (normal style only)
  noEmpty?: boolean // leave out the empty "Nothing selected" line (a choice is always made)
}

export function SelectField(props: SelectFieldProps) {
  const id = useId()
  const { label, value, onChange, required, floating, options, placeholder = 'Nothing selected', noEmpty } = props
  return (
    <div className={fieldClass(props)}>
      <select id={id} value={value} required={required} onChange={(event) => onChange(event.target.value)}>
        {!noEmpty && <option value="">{floating ? '' : placeholder}</option>}
        {options.map((option) => {
          const choice = typeof option === 'string' ? { value: option, label: option } : option
          return (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          )
        })}
      </select>
      <Label htmlFor={id} label={label} required={required} />
    </div>
  )
}
