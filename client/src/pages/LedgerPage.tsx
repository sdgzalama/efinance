import { faFileExcel, faPrint } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useCallback, useState } from 'react'
import { useSearchParams } from 'react-router'
import { SelectField } from '../components/Field'
import ListPage from '../components/ListPage'
import PeriodFilter from '../components/PeriodFilter'
import PrintSheet from '../components/PrintSheet'
import { downloadCsv } from '../download'
import { dateText, money, periodDates, plural } from '../format'
import { useApi } from '../hooks'
import { can } from '../permissions'
import type { Account, Branch, Ledger, User } from '../types'

type Mode = 'cashbook' | 'statement' | 'ledger'
type Props = { mode: Mode; user: User; branches: Branch[]; branchId: number | null }

const TITLES: Record<Mode, string> = { cashbook: 'Cash Book', statement: 'Statement', ledger: 'General Ledgers' }

// One account over a period, line by line with the balance after each line. Three screens use it:
// - Cash Book (#/cashbook): the money accounts, together or one by one; "Only mine" is eFinance's
//   "My Cashbook"
// - Statement (#/statement): one bank or mobile money account
// - General Ledgers (#/ledgers): any account
//
// Other screens link here with ?account=5 (open that account) or ?mine=1. `key` makes the screen
// start afresh when such a link is used while it is already open.
function LedgerPage(props: Props) {
  const [address] = useSearchParams()
  return <Screen key={address.toString()} address={address} {...props} />
}

function Screen({ mode, user, branches, branchId, address }: Props & { address: URLSearchParams }) {
  const [period, setPeriod] = useState(() => periodDates('month'))
  const [chosen, setChosen] = useState(address.get('account') ?? '')
  const [allBranches, setAllBranches] = useState(false)
  const [onlyMine, setOnlyMine] = useState(address.get('mine') === '1' || !can(user, 'books.view'))
  const [printing, setPrinting] = useState(false)
  const stopPrinting = useCallback(() => setPrinting(false), [])

  const { data: chart } = useApi<{ accounts: Account[] }>(
    branchId === null ? null : `/api/accounts?branchId=${branchId}`,
  )
  const accounts = (chart?.accounts ?? []).filter((account) => {
    if (mode === 'ledger') return true
    // A statement is what a bank or phone company sends; for the cash box there is the cash book.
    return account.isMoney && (mode === 'cashbook' || account.code !== '1000')
  })
  const choices = accounts.map((account) => ({
    value: String(account.id),
    label: mode === 'ledger' ? `${account.code} ${account.name}` : account.name,
  }))
  if (mode === 'cashbook') choices.unshift({ value: 'money', label: 'All money accounts' })
  const account = chosen || choices[0]?.value || ''
  const thisBranch = branches.find((branch) => branch.id === branchId)?.name ?? 'This branch'

  const query = new URLSearchParams({
    account,
    branchId: allBranches ? '' : String(branchId ?? ''),
    from: period.from,
    to: period.to,
    userId: onlyMine ? String(user.id) : '',
  })
  const noDates = period.from === '' || period.to === ''
  const waiting = branchId === null || account === '' || noDates
  const api = useApi<Ledger>(waiting ? null : `/api/ledger?${query.toString()}`)
  const ledger = api.data
  const ready = ledger !== null && !api.loading && !noDates // not while the old answer still shows under new filters
  const isMoney = mode !== 'ledger'
  const titleIn = isMoney ? 'Cash In (Dr)' : 'Debit (Dr)'
  const titleOut = isMoney ? 'Cash Out (Cr)' : 'Credit (Cr)'

  let note = ''
  if (ledger) {
    note = plural(ledger.count, 'transaction')
    if (ledger.count > ledger.lines.length) {
      note += ` (the first ${ledger.lines.length} are shown; choose a shorter period)`
    }
  }

  function saveExcel(data: Ledger) {
    downloadCsv(`${TITLES[mode]} ${data.account} ${period.from} to ${period.to}`, [
      ['Date', 'TransID', 'Title', 'Descriptions', 'Account', titleIn, titleOut, 'Balance', 'Staff Name'],
      [period.from, '', 'Opening Balance', '', '', '', '', data.opening, ''],
      ...data.lines.map((line) => [
        line.date,
        line.entryId,
        line.title,
        line.description,
        line.account,
        line.debit,
        line.credit,
        line.balance,
        line.createdBy,
      ]),
      [period.to, '', 'Closing Balance', '', '', data.debit, data.credit, data.closing, ''],
    ])
  }

  return (
    <>
      <ListPage
        title={TITLES[mode]}
        api={api}
        empty={false}
        hint={noDates ? 'Choose the dates' : undefined}
        note={note}
        filters={
          <>
            <SelectField label="Account" noEmpty options={choices} value={account} onChange={setChosen} />
            <PeriodFilter value={period} onChange={setPeriod} />
            <SelectField
              label="Branch"
              noEmpty
              options={[
                { value: 'this', label: thisBranch },
                ...(user.allBranches ? [{ value: 'all', label: 'All branches' }] : []),
              ]}
              value={allBranches ? 'all' : 'this'}
              onChange={(value) => setAllBranches(value === 'all')}
            />
            {mode === 'cashbook' && (
              <SelectField
                label="Staff Name"
                noEmpty
                options={[
                  ...(can(user, 'books.view') ? [{ value: 'everyone', label: 'Everyone' }] : []),
                  { value: 'mine', label: 'Only mine' },
                ]}
                value={onlyMine ? 'mine' : 'everyone'}
                onChange={(value) => setOnlyMine(value === 'mine')}
              />
            )}
          </>
        }
        actions={
          <>
            <button type="button" className="btn btn-outlined" disabled={!ready} onClick={() => setPrinting(true)}>
              <FontAwesomeIcon icon={faPrint} /> Print
            </button>
            <button
              type="button"
              className="btn btn-outlined"
              disabled={!ready}
              onClick={() => ledger && saveExcel(ledger)}
            >
              <FontAwesomeIcon icon={faFileExcel} /> Excel
            </button>
          </>
        }
      >
        {ledger && (
          <LedgerTable ledger={ledger} from={period.from} titleIn={titleIn} titleOut={titleOut} className="data-table" />
        )}
      </ListPage>

      {printing && ledger && (
        <PrintSheet
          title={`${TITLES[mode].toUpperCase()}: ${ledger.account}, ${dateText(period.from)} to ${dateText(period.to)}`}
          branchName={allBranches ? 'All branches' : thisBranch}
          printedBy={user.fullName ?? user.username}
          onDone={stopPrinting}
        >
          <LedgerTable ledger={ledger} from={period.from} titleIn={titleIn} titleOut={titleOut} className="print-table" />
        </PrintSheet>
      )}
    </>
  )
}

type TableProps = { ledger: Ledger; from: string; titleIn: string; titleOut: string; className: string }

// The same table for the screen and for paper.
function LedgerTable({ ledger, from, titleIn, titleOut, className }: TableProps) {
  const amount = (value: number) => (value === 0 ? '' : money(value))
  return (
    <table className={className}>
      <thead>
        <tr>
          <th>Date</th>
          <th>TransID</th>
          <th>Account</th>
          <th>Descriptions</th>
          <th className="is-number">{titleIn}</th>
          <th className="is-number">{titleOut}</th>
          <th className="is-number">Balance</th>
          <th>Staff Name</th>
        </tr>
      </thead>
      <tbody>
        <tr className="is-strong">
          <td>{dateText(from)}</td>
          <td />
          <td colSpan={4}>Opening Balance</td>
          <td className="is-number">{money(ledger.opening)}</td>
          <td />
        </tr>
        {ledger.lines.map((line) => (
          <tr key={line.id}>
            <td>{dateText(line.date)}</td>
            <td>{String(line.entryId).padStart(6, '0')}</td>
            <td>{line.account}</td>
            <td className="is-wrap">
              {line.title}
              {line.description && <span className="muted-text"> · {line.description}</span>}
            </td>
            <td className="is-number">{amount(line.debit)}</td>
            <td className="is-number">{amount(line.credit)}</td>
            <td className="is-number">{money(line.balance)}</td>
            <td>{line.createdBy}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={4}>Closing Balance</td>
          <td className="is-number">{money(ledger.debit)}</td>
          <td className="is-number">{money(ledger.credit)}</td>
          <td className="is-number">{money(ledger.closing)}</td>
          <td />
        </tr>
      </tfoot>
    </table>
  )
}

export default LedgerPage
