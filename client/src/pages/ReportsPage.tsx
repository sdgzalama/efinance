import { faRectangleList } from '@fortawesome/free-regular-svg-icons'
import { faChartLine, faTable } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState } from 'react'
import LineChart, { type ChartSeries } from '../components/LineChart'
import PageMessage from '../components/PageMessage'
import ReportLayout from '../components/ReportLayout'
import { greeting, money, timeAgo } from '../format'
import { useApi } from '../hooks'
import type { Dashboard, DashboardTotals, Goal, User, WeekComparison } from '../types'

// Text colours (see "tone-…" in main.css): eFinance's colours, a little deeper where needed
// so the figures stay readable on a phone screen.
type Tone = 'dark' | 'gold' | 'red' | 'blue' | 'green'

// The figure cards, in eFinance's order, four per row. "Loans Released Today" (a different kind
// of card) goes in 8th place, see below.
const STAT_CARDS: { key: keyof DashboardTotals; label: string; tone: Tone; badge: Tone; boxed?: boolean }[] = [
  { key: 'total', label: 'Total Outstanding', tone: 'dark', badge: 'green', boxed: true },
  { key: 'principal', label: 'Principal Outstanding', tone: 'dark', badge: 'green' },
  { key: 'interest', label: 'Interest Outstanding', tone: 'dark', badge: 'green' },
  { key: 'fees', label: 'Fees Outstanding', tone: 'dark', badge: 'green' },
  { key: 'penalty', label: 'Penalty Outstanding', tone: 'gold', badge: 'gold' },
  { key: 'aging', label: 'Aging Loans', tone: 'red', badge: 'red' },
  { key: 'arrears', label: 'In Arrears', tone: 'gold', badge: 'green' },
  { key: 'expectedDisbursement', label: 'Expected Disbursement', tone: 'blue', badge: 'blue' },
  { key: 'disbursementToday', label: 'Disbursement Today', tone: 'green', badge: 'green' },
  { key: 'expectingCollections', label: 'Expecting Collections', tone: 'blue', badge: 'blue' },
  { key: 'collectionsToday', label: 'Collections Today', tone: 'green', badge: 'green' },
]

const GOALS: { key: keyof Dashboard['goals']; title: string; edge: 'green' | 'blue' | 'red' }[] = [
  { key: 'daily', title: 'Daily Goal Completion', edge: 'green' },
  { key: 'weekly', title: 'Weekly Goal Completion', edge: 'blue' },
  { key: 'monthly', title: 'Monthly Goal Completion', edge: 'red' },
]

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

// Chart line colours: this week in green, last week in grey and dashed (checked for colour blindness).
const CURRENT_WEEK = '#3f9f5a'
const PREVIOUS_WEEK = '#a9b5c9'

type Props = {
  user: User
  branchId: number | null // the branch picked in the top bar; the figures are for that branch
}

// Reports → Dashboard Reports, copied from eFinance. Every figure is worked out by the server
// from the loans, instalments and repayments tables (server/src/routes/reports.ts).
function ReportsPage({ user, branchId }: Props) {
  const { data, error, loading, reload } = useApi<Dashboard>(
    branchId === null ? null : `/api/reports/dashboard?branchId=${branchId}`,
  )
  const [hello] = useState(() => greeting(new Date().getHours()))

  let content
  if (error) content = <PageMessage text={error} onRetry={reload} />
  else if (!data) content = <PageMessage text="Loading…" />
  else content = <DashboardFigures data={data} refreshing={loading} />

  return (
    <ReportLayout title="Dashboard" user={user}>
      <section className="card greeting-card">
        <p className="greeting-hello">{hello}</p>
        <p className="greeting-name">{user.fullName ?? user.username}</p>
        <p className="greeting-seen">
          {user.secondsSinceLastSeen === null
            ? 'Welcome, this is your first sign-in'
            : `Last seen ${timeAgo(user.secondsSinceLastSeen)}`}
        </p>
      </section>

      {content}
    </ReportLayout>
  )
}

// The 12 figure cards, the 3 goal cards and the 2 charts.
// While new figures load (e.g. after changing branch) the old ones stay, faded.
function DashboardFigures({ data, refreshing }: { data: Dashboard; refreshing: boolean }) {
  const { totals, releasedToday, goals, charts } = data
  const released = releasedToday.newLoans + releasedToday.restructured

  return (
    <div className={refreshing ? 'dashboard is-loading' : 'dashboard'}>
      <div className="stat-grid">
        {STAT_CARDS.slice(0, 7).map((card) => (
          <StatCard key={card.key} card={card} figure={totals[card.key]} />
        ))}

        <div className="stat-card">
          <Badge count={released} tone="green" />
          <div className="stat-body">
            <p className="stat-label">Loans Released Today</p>
            <p className="stat-line tone-green">{releasedToday.newLoans} - New Loans</p>
            <p className="stat-line tone-blue">{releasedToday.restructured} - Restructured Loans</p>
          </div>
        </div>

        {STAT_CARDS.slice(7).map((card) => (
          <StatCard key={card.key} card={card} figure={totals[card.key]} />
        ))}
      </div>

      <div className="goal-grid">
        {GOALS.map((goal) => (
          <GoalCard key={goal.key} title={goal.title} edge={goal.edge} goal={goals[goal.key]} />
        ))}
      </div>

      <ChartCard title="Loans Released" tone="red" week={charts.released} />
      <ChartCard title="Loans Collections" tone="blue" week={charts.collections} />
    </div>
  )
}

// The number of loans, in a light-green circle.
function Badge({ count, tone }: { count: number; tone: Tone }) {
  return (
    <span className={`stat-badge tone-${tone}`}>
      {count}
      <span className="visually-hidden"> loans</span>
    </span>
  )
}

type StatCardProps = {
  card: (typeof STAT_CARDS)[number] // label and colours, from the list at the top
  figure: { count: number; amount: number }
}

function StatCard({ card, figure }: StatCardProps) {
  const { label, tone, badge, boxed } = card
  return (
    <div className="stat-card">
      <Badge count={figure.count} tone={badge} />
      <div className="stat-body">
        <p className="stat-label">{label}</p>
        <p className={`stat-value tone-${tone}${boxed ? ' is-boxed' : ''}`}>{money(figure.amount)}</p>
      </div>
    </div>
  )
}

// "Daily Goal Completion (40%)": money collected against money due, with a progress bar.
function GoalCard({ title, edge, goal }: { title: string; edge: string; goal: Goal }) {
  const percent = goal.due > 0 ? Math.round((goal.collected / goal.due) * 100) : 0
  const filled = Math.min(percent, 100)
  return (
    <div className={`goal-card edge-${edge}`}>
      <span className="goal-icon">
        <FontAwesomeIcon icon={faRectangleList} />
      </span>
      <div className="goal-body">
        <p className="goal-title">
          {title} ({percent}%)
        </p>
        <p className="goal-figures">
          <span>Collections/Due</span>
          <span>
            <span className="tone-green">{money(goal.collected)}</span>/<span className="tone-red">{money(goal.due)}</span>
          </span>
        </p>
        <div
          className="goal-bar"
          role="progressbar"
          aria-label={title}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={filled}
        >
          <span style={{ width: `${filled}%` }} />
        </div>
      </div>
    </div>
  )
}

// A white card with a coloured title, the Weekly picker, and the chart, which can be switched
// to a table of the same numbers.
function ChartCard({ title, tone, week }: { title: string; tone: Tone; week: WeekComparison }) {
  const [asTable, setAsTable] = useState(false)
  const series: ChartSeries[] = [
    { name: 'Current Week', values: week.current, color: CURRENT_WEEK },
    { name: 'Previous Week', values: week.previous, color: PREVIOUS_WEEK, dashed: true },
  ]

  return (
    <section className="card chart-card">
      <header className="chart-card-header">
        <h2 className={`chart-card-title tone-${tone}`}>{title}</h2>
        <div className="chart-card-tools">
          <button
            type="button"
            className="chart-view-button"
            aria-pressed={asTable}
            aria-label={asTable ? 'Show as chart' : 'Show as table'}
            title={asTable ? 'Show as chart' : 'Show as table'}
            onClick={() => setAsTable(!asTable)}
          >
            <FontAwesomeIcon icon={asTable ? faChartLine : faTable} />
          </button>
          {/* Only weekly for now; monthly can be added here later. */}
          <select className="chart-period" aria-label={`${title} period`} defaultValue="Weekly">
            <option>Weekly</option>
          </select>
        </div>
      </header>

      <div className="chart-card-body">
        {asTable ? (
          <div className="table-wrap">
            <table className="data-table chart-table">
              <thead>
                <tr>
                  <th>Day</th>
                  {series.map((line) => (
                    <th key={line.name} className="is-number">
                      {line.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {DAYS.map((day, index) => (
                  <tr key={day}>
                    <td>{day}</td>
                    {series.map((line) => (
                      <td key={line.name} className="is-number">
                        {money(line.values[index] ?? 0)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <LineChart
            labels={DAYS}
            series={series}
            description={`${title}: amount per day, this week compared with last week`}
          />
        )}
      </div>
    </section>
  )
}

export default ReportsPage
