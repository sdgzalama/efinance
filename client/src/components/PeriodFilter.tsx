import { PERIODS, periodDates, type Period } from '../format'
import { SelectField, TextField } from './Field'

type Props = {
  value: Period
  onChange: (value: Period) => void
  allowAll?: boolean // also offer "All dates"
}

// eFinance's date filter: Today, This Week, This Month … or any two dates.
// Choosing a period fills in the dates; changing a date makes it "Other dates".
function PeriodFilter({ value, onChange, allowAll }: Props) {
  return (
    <>
      <SelectField
        label="Period"
        noEmpty
        options={[
          ...(allowAll ? [{ value: 'all', label: 'All dates' }] : []),
          ...PERIODS,
          { value: 'custom', label: 'Other dates' },
        ]}
        value={value.preset}
        onChange={(preset) => onChange(preset === 'custom' ? { ...value, preset } : periodDates(preset))}
      />
      <TextField
        label="Start Date"
        type="date"
        value={value.from}
        onChange={(from) => onChange({ ...value, preset: 'custom', from })}
      />
      <TextField
        label="End Date"
        type="date"
        value={value.to}
        onChange={(to) => onChange({ ...value, preset: 'custom', to })}
      />
    </>
  )
}

export default PeriodFilter
