import { money as moneyText } from '../format'
import type { MoneyChoice } from '../hooks'
import { SelectField } from './Field'

type Props = {
  label: string // "Paid from", "Payment Mode" …
  choice: MoneyChoice // from useMoneyAccount
  spending?: number // the amount that goes out: warns when there isn't that much
}

// Cash in Hand, Mobile Money or a bank account. When money goes out it also shows what is there.
// It only warns and doesn't refuse: the books may simply not be up to date yet.
function MoneyAccountField({ label, choice, spending }: Props) {
  const balance = choice.account?.balance ?? 0
  return (
    <div>
      <SelectField
        label={label}
        required
        noEmpty
        options={choice.accounts.map((account) => ({ value: String(account.id), label: account.name }))}
        value={choice.id}
        onChange={choice.setId}
      />
      {spending !== undefined && choice.account && (
        <p className={spending > balance ? 'field-hint tone-red' : 'field-hint'}>
          Balance TZS {moneyText(balance)}
          {spending > balance && ': this is more than there is'}
        </p>
      )}
    </div>
  )
}

export default MoneyAccountField
