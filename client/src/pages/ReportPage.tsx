import { faFileExcel, faPrint } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useCallback, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router'
import { SelectField, TextField, type Choice } from '../components/Field'
import ListCard from '../components/ListCard'
import PeriodFilter from '../components/PeriodFilter'
import PrintSheet from '../components/PrintSheet'
import ReportLayout from '../components/ReportLayout'
import { downloadCsv } from '../download'
import { dateText, money, periodDates, todayIso } from '../format'
import { useApi } from '../hooks'
import { findReport, type ReportInfo } from '../reports'
import type { Branch, LoanOptions, Report, ReportColumn, ReportValue, User } from '../types'

type Props = { user: User; branches: Branch[]; branchId: number | null }

// Every report except the dashboard (#/reports/active, #/reports/trial-balance …).
// The server answers each one in the same shape: columns and rows. So this one screen can show,
// print and export all of them. Which boxes stand above the table is written in reports.ts.
function ReportPage(props: Props) {
  const { name } = useParams()
  const report = findReport(name)
  if (!report) return <Navigate to="/reports" replace />
  return (
    <ReportLayout title={report.title} user={props.user}>
      {/* `key`: another report starts with its own filters. */}
      <ReportScreen key={report.name} report={report} {...props} />
    </ReportLayout>
  )
}

const valueOf = (choice: Choice) => (typeof choice === 'string' ? choice : choice.value)
const labelOf = (choices: Choice[], value: string) => {
  const choice = choices.find((item) => valueOf(item) === value)
  return typeof choice === 'object' ? choice.label : choice
}

function ReportScreen({ report, user, branches, branchId }: Props & { report: ReportInfo }) {
  const { title, dates, types, staff, account } = report
  const [period, setPeriod] = useState(() => periodDates(report.start ?? 'month'))
  const [day, setDay] = useState(todayIso)
  const [type, setType] = useState(() => (types ? valueOf(types[0]!) : 'any'))
  const [allBranches, setAllBranches] = useState(false)
  const [officerId, setOfficerId] = useState('any')
  const [accountId, setAccountId] = useState('any')
  const [printing, setPrinting] = useState(false)
  const stopPrinting = useCallback(() => setPrinting(false), [])

  // The names for the staff and Payment Mode boxes.
  const { data: options } = useApi<LoanOptions>(staff || account ? '/api/loans/options' : null)
  const choices = (items: { id: number; name: string }[] = []): Choice[] => [
    { value: 'any', label: '(Any)' },
    ...items.map((item) => ({ value: String(item.id), label: item.name })),
  ]
  const officers = choices(options?.officers)
  const accounts = choices(options?.moneyAccounts)

  let { from, to } = period
  if (dates === 'now') from = to = todayIso()
  if (dates === 'day') from = to = day
  if (dates === 'period' && period.preset === 'all') [from, to] = ['2000-01-01', todayIso()]

  const chosen = (value: string) => (value === 'any' ? '' : value)
  const query = new URLSearchParams({
    branchId: allBranches ? '' : String(branchId ?? ''),
    from,
    to,
    type: chosen(type),
    officerId: chosen(officerId),
    accountId: chosen(accountId),
  })
  const noDates = from === '' || to === ''
  const waiting = branchId === null || noDates
  const api = useApi<Report>(waiting ? null : `/api/reports/${report.name}?${query.toString()}`)
  const data = api.data

  // "16.12.2026" or "01.12.2026 to 16.12.2026", and the other choices: for paper and for Excel.
  const when =
    period.preset === 'all' && dates === 'period'
      ? 'All dates'
      : from === to
        ? dateText(to)
        : `${dateText(from)} to ${dateText(to)}`
  const thisBranch = branches.find((branch) => branch.id === branchId)?.name ?? 'This branch'
  const branchName = allBranches ? 'All branches' : thisBranch
  const picked = [
    types && type !== 'any' ? `Report Type: ${labelOf(types, type)}` : '',
    staff && officerId !== 'any' ? `${staff}: ${labelOf(officers, officerId)}` : '',
    account && accountId !== 'any' ? `Payment Mode: ${labelOf(accounts, accountId)}` : '',
  ]
    .filter(Boolean)
    .join(' · ')

  function saveExcel({ columns, rows, totals }: Report) {
    const cell = (column: ReportColumn, value: ReportValue | undefined) =>
      column.kind === 'loan' ? loanNumber(value) : (value ?? null)
    downloadCsv(from === to ? `${title} ${to}` : `${title} ${from} to ${to}`, [
      columns.map((column) => column.label),
      ...rows.map((row) => columns.map((column) => cell(column, row.values[column.key]))),
      ...(totals ? [columns.map((column, index) => totals[column.key] ?? (index === 0 ? 'Total' : null))] : []),
    ])
  }

  const ready = data !== null && !api.loading && !noDates
  return (
    <>
      <ListCard
        api={api}
        empty={data?.rows.length === 0}
        hint={noDates ? 'Choose the dates' : undefined}
        note={data?.note}
        filters={
          <>
            {types && <SelectField label="Report Type" noEmpty options={types} value={type} onChange={setType} />}
            {dates === 'period' && (
              <PeriodFilter value={period} onChange={setPeriod} allowAll={report.start === 'all'} />
            )}
            {dates === 'day' && <TextField label="As of" type="date" value={day} onChange={setDay} />}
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
            {staff && (
              <SelectField label={staff} noEmpty options={officers} value={officerId} onChange={setOfficerId} />
            )}
            {account && (
              <SelectField label="Payment Mode" noEmpty options={accounts} value={accountId} onChange={setAccountId} />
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
              onClick={() => data && saveExcel(data)}
            >
              <FontAwesomeIcon icon={faFileExcel} /> Excel
            </button>
          </>
        }
      >
        {data && <ReportTable report={data} className="data-table" links />}
      </ListCard>

      {printing && data && (
        <PrintSheet
          title={`${title.toUpperCase()} REPORT, ${when}`}
          branchName={branchName}
          printedBy={user.fullName ?? user.username}
          wide={data.columns.length > 7}
          onDone={stopPrinting}
        >
          {picked && <p>{picked}</p>}
          <ReportTable report={data} className="print-table" />
          {data.note && <p>{data.note}</p>}
        </PrintSheet>
      )}
    </>
  )
}

// Loan 16 is written "000016", as on the other screens.
const loanNumber = (id: ReportValue | undefined) => (id ? String(id).padStart(6, '0') : '')

// The same table for the screen and for paper (no links there).
function ReportTable({ report, className, links }: { report: Report; className: string; links?: boolean }) {
  const { columns, rows, totals } = report
  const align = (column: ReportColumn) =>
    column.kind === 'money' || column.kind === 'number' ? 'is-number' : undefined

  function show(column: ReportColumn, value: ReportValue | undefined) {
    if (value === null || value === undefined) return ''
    if (column.kind === 'money') return money(Number(value))
    if (column.kind === 'date') return dateText(String(value))
    if (column.kind === 'loan') return links ? <Link to={`/loans/${value}`}>{loanNumber(value)}</Link> : loanNumber(value)
    return value
  }

  return (
    <table className={className}>
      <thead>
        <tr>
          {columns.map((column) => (
            <th key={column.key} className={align(column)}>
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={index} className={row.look && `is-${row.look}`}>
            {columns.map((column) => (
              <td key={column.key} className={align(column)}>
                {show(column, row.values[column.key])}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      {totals && (
        <tfoot>
          <tr>
            {columns.map((column, index) => (
              <td key={column.key} className={align(column)}>
                {index === 0 ? 'Total' : show(column, totals[column.key])}
              </td>
            ))}
          </tr>
        </tfoot>
      )}
    </table>
  )
}

export default ReportPage
