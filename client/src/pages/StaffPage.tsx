import { faPlus } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState } from 'react'
import { Link } from 'react-router'
import { apiPost } from '../api'
import ActionDialog from '../components/ActionDialog'
import { TextField } from '../components/Field'
import ListPage, { type Tab } from '../components/ListPage'
import PasswordField from '../components/PasswordField'
import { dateText, dateTimeText, todayIso } from '../format'
import { useApi, useDebounced } from '../hooks'
import { can } from '../permissions'
import type { StaffMember, User } from '../types'

type View = 'active' | 'suspended' | 'blocked'
const TABS: Tab<View>[] = [
  { value: 'active', label: 'Active' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'blocked', label: 'Blocked' },
]

type Doing = { what: 'block' | 'unblock' | 'suspend' | 'unsuspend' | 'password'; member: StaffMember }

// H Resource → Staff (#/hr/staff): everyone who can sign in to this side of the app.
function StaffPage({ user }: { user: User }) {
  const [view, setView] = useState<View>('active')
  const [search, setSearch] = useState('')
  const [doing, setDoing] = useState<Doing | null>(null)
  const query = new URLSearchParams({ view, search: useDebounced(search.trim(), 300) })
  const api = useApi<{ staff: StaffMember[] }>(`/api/staff?${query.toString()}`)
  const staff = api.data?.staff ?? []
  const canSave = can(user, 'staff.save')

  return (
    <>
      <ListPage
        title="Staff"
        tabs={TABS}
        tab={view}
        onTab={setView}
        api={api}
        empty={staff.length === 0}
        note={`${staff.length} staff`}
        filters={
          <TextField
            label="Search name, phone, role…"
            type="search"
            floating
            value={search}
            onChange={setSearch}
            className="list-search"
          />
        }
        actions={
          canSave && (
            <Link to="/hr/staff/new" className="btn btn-outlined">
              <FontAwesomeIcon icon={faPlus} /> Add Staff
            </Link>
          )
        }
      >
        <table className="data-table">
          <thead>
            <tr>
              <th>StaffID</th>
              <th>Full Name</th>
              <th>Gender</th>
              <th>Phone</th>
              <th>Email</th>
              <th>Address</th>
              <th>Username</th>
              <th>Role</th>
              <th>Branches</th>
              <th>{view === 'suspended' ? 'Suspended until' : 'Last sign-in'}</th>
              {canSave && <th className="is-center">Options</th>}
            </tr>
          </thead>
          <tbody>
            {staff.map((member) => (
              <tr key={member.id}>
                <td>{member.staffNumber}</td>
                <td>{member.fullName ?? member.username}</td>
                <td>{member.gender}</td>
                <td>{member.phone}</td>
                <td>{member.email}</td>
                <td className="is-wrap">{member.address}</td>
                <td>{member.username}</td>
                <td>{member.role}</td>
                <td className="is-wrap">
                  {member.allBranches ? 'All' : member.branches.map((branch) => branch.name).join(', ')}
                </td>
                <td>
                  {view === 'suspended' ? dateText(member.suspendedUntil) : dateTimeText(member.lastLoginAt) || 'Never'}
                </td>
                {canSave && (
                  <td className="is-center">
                    <div className="row-actions">
                      <Link to={`/hr/staff/${member.id}/edit`} className="btn btn-row">
                        Edit
                      </Link>
                      {/* Nobody can block or reset themselves; an administrator is for administrators. */}
                      {member.id !== user.id && (user.isAdmin || !member.isAdmin) && (
                        <>
                          <button
                            type="button"
                            className="btn btn-row"
                            onClick={() => setDoing({ what: 'password', member })}
                          >
                            Reset password
                          </button>
                          {view !== 'blocked' && (
                            <button
                              type="button"
                              className="btn btn-row"
                              onClick={() => setDoing({ what: view === 'suspended' ? 'unsuspend' : 'suspend', member })}
                            >
                              {view === 'suspended' ? 'End suspension' : 'Suspend'}
                            </button>
                          )}
                          <button
                            type="button"
                            className={view === 'blocked' ? 'btn btn-row' : 'btn btn-row is-danger'}
                            onClick={() => setDoing({ what: view === 'blocked' ? 'unblock' : 'block', member })}
                          >
                            {view === 'blocked' ? 'Unblock' : 'Block'}
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </ListPage>
      {doing && <DoDialog doing={doing} onClose={() => setDoing(null)} onDone={api.reload} />}
    </>
  )
}

const DIALOGS: Record<Doing['what'], { title: string; confirm: string; done: string; danger?: boolean }> = {
  block: { title: 'Block staff', confirm: 'Yes, block', done: 'Blocked', danger: true },
  unblock: { title: 'Unblock staff', confirm: 'Yes, unblock', done: 'Unblocked' },
  suspend: { title: 'Suspend staff', confirm: 'Suspend', done: 'Suspended', danger: true },
  unsuspend: { title: 'End suspension', confirm: 'Yes, end it', done: 'Suspension ended' },
  password: { title: 'Reset password', confirm: 'Save password', done: 'Password saved' },
}

function DoDialog({ doing, onClose, onDone }: { doing: Doing; onClose: () => void; onDone: () => void }) {
  const { what, member } = doing
  const [until, setUntil] = useState(todayIso)
  const [password, setPassword] = useState('')
  const { title, confirm, done, danger } = DIALOGS[what]
  const name = <strong>{member.fullName ?? member.username}</strong>

  const send = () => {
    const path = `/api/staff/${member.id}`
    if (what === 'password') return apiPost(`${path}/password`, { password })
    if (what === 'block' || what === 'unblock') return apiPost(`${path}/block`, { blocked: what === 'block' })
    return apiPost(`${path}/suspend`, { until: what === 'suspend' ? until : null })
  }

  return (
    <ActionDialog
      title={title}
      confirmLabel={confirm}
      danger={danger}
      done={done}
      ready={what === 'password' ? password.length >= 8 : what !== 'suspend' || until !== ''}
      onClose={onClose}
      onSubmit={async () => {
        await send()
        onDone()
      }}
    >
      {what === 'block' && (
        <p className="dialog-text">
          {name} is signed out everywhere and can't sign in again until you unblock them. Their work stays as it is.
        </p>
      )}
      {what === 'unblock' && <p className="dialog-text">{name} can sign in again.</p>}
      {what === 'unsuspend' && <p className="dialog-text">{name} can sign in again from now on.</p>}
      {what === 'suspend' && (
        <>
          <p className="dialog-text">{name} can't sign in up to and including this day.</p>
          <TextField label="Until" type="date" required min={todayIso()} value={until} onChange={setUntil} />
        </>
      )}
      {what === 'password' && (
        <>
          <p className="dialog-text">
            Choose a password for {name} and tell it to them. They must choose their own when they sign in.
          </p>
          <div>
            <PasswordField
              label="New password"
              autoComplete="new-password"
              startShown
              value={password}
              onChange={setPassword}
            />
            <p className="field-hint">At least 8 characters</p>
          </div>
        </>
      )}
    </ActionDialog>
  )
}

export default StaffPage
