import type { ReactNode } from 'react'
import Breadcrumb from './Breadcrumb'
import ListCard, { type ListCardProps } from './ListCard'

export type Tab<T extends string> = { value: T; label: string }

type Props<T extends string> = ListCardProps & {
  title: string
  tabs?: Tab<T>[] // e.g. Expenses | Cancelled Expenses
  tab?: T
  onTab?: (tab: T) => void
  above?: ReactNode // between the tabs and the list, e.g. balances
}

// The frame every list screen has: the title, the tabs, and the card with the list (ListCard).
function ListPage<T extends string>({ title, tabs, tab, onTab, above, ...card }: Props<T>) {
  return (
    <div className="page-band">
      <div className="page-container is-wide">
        <Breadcrumb title={title} />
        {tabs && (
          <nav className="tabs is-plain loan-views" aria-label={title}>
            {tabs.map((item) => (
              <button
                key={item.value}
                type="button"
                className={tab === item.value ? 'tab is-active' : 'tab'}
                aria-current={tab === item.value ? 'page' : undefined}
                onClick={() => onTab?.(item.value)}
              >
                {item.label}
              </button>
            ))}
          </nav>
        )}
        {above}
        <ListCard {...card} />
      </div>
    </div>
  )
}

export default ListPage
