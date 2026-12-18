import { faCircleArrowLeft } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { apiPost, apiPut, errorMessage } from '../api'
import Breadcrumb from '../components/Breadcrumb'
import CheckList from '../components/CheckList'
import { SelectField, TextField } from '../components/Field'
import PageMessage from '../components/PageMessage'
import PasswordField from '../components/PasswordField'
import { useToast } from '../components/toast-context'
import { useApi } from '../hooks'
import type { Branch, Role, StaffMember, User } from '../types'

type Props = { user: User; branches: Branch[] }

// Add Staff (#/hr/staff/new) and Edit Staff (#/hr/staff/4/edit).
function StaffFormPage({ user, branches }: Props) {
  const { id } = useParams()
  const roles = useApi<{ roles: Role[] }>('/api/roles')
  const found = useApi<{ member: StaffMember }>(id ? `/api/staff/${id}` : null)
  const error = roles.error ?? found.error

  let body
  if (error) body = <PageMessage text={error} onRetry={roles.error ? roles.reload : found.reload} />
  else if (!roles.data || (id && !found.data)) body = <PageMessage text="Loading…" />
  else {
    body = (
      <StaffForm
        key={id ?? 'new'}
        member={found.data?.member ?? null}
        roles={roles.data.roles}
        user={user}
        branches={branches}
      />
    )
  }
  return (
    <div className="page-band">
      <div className="page-container">
        <Breadcrumb title={id ? 'Edit Staff' : 'Add Staff'} />
        <div className="card form-card">{body}</div>
      </div>
    </div>
  )
}

function StaffForm({ member, roles, user, branches }: Props & { member: StaffMember | null; roles: Role[] }) {
  const navigate = useNavigate()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState(() => ({
    fullName: member?.fullName ?? '',
    gender: member?.gender ?? '',
    phone: member?.phone ?? '',
    email: member?.email ?? '',
    address: member?.address ?? '',
    username: member?.username ?? '',
    password: '',
    roleId: String(member?.roleId ?? ''),
  }))
  const [allBranches, setAllBranches] = useState(member ? member.allBranches : user.allBranches)
  const [branchIds, setBranchIds] = useState(member?.branches.map((branch) => branch.id) ?? [])
  const change = (name: keyof typeof info) => (value: string) => setInfo((current) => ({ ...current, [name]: value }))

  // Your own role and branches can only be changed by someone else.
  const isMe = member?.id === user.id
  // Only roles that can't do more than you can be given; the server checks this too.
  const within = (role: Role) =>
    user.isAdmin || (!role.isAdmin && role.permissions.every((item) => user.permissions.includes(item)))
  const ready =
    info.fullName.trim() !== '' &&
    info.gender !== '' &&
    info.username.trim() !== '' &&
    info.roleId !== '' &&
    (member !== null || info.password.length >= 8) &&
    (allBranches || branchIds.length > 0) &&
    !busy

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!ready) return
    setBusy(true)
    try {
      const body = { ...info, allBranches, branchIds }
      if (member) await apiPut(`/api/staff/${member.id}`, body)
      else await apiPost('/api/staff', body)
      toast.success(member ? 'Staff updated' : 'Staff added')
      navigate('/hr/staff')
    } catch (error) {
      toast.error(errorMessage(error))
      setBusy(false)
    }
  }

  return (
    <form className="form-fields group-details" noValidate onSubmit={(event) => void save(event)}>
      <h2 className="form-heading">Personal details</h2>
      <TextField label="Full name" required maxLength={100} value={info.fullName} onChange={change('fullName')} />
      <SelectField label="Gender" required options={['Male', 'Female']} value={info.gender} onChange={change('gender')} />
      <TextField label="Phone" type="tel" maxLength={20} value={info.phone} onChange={change('phone')} />
      <TextField label="Email" inputMode="email" maxLength={150} value={info.email} onChange={change('email')} />
      <TextField label="Address" maxLength={255} value={info.address} onChange={change('address')} />

      <h2 className="form-heading">Signing in</h2>
      <TextField
        label="Username"
        required
        maxLength={50}
        placeholder="For example amina.j"
        value={info.username}
        onChange={change('username')}
      />
      {!member && (
        <div>
          <PasswordField
            label="First password"
            autoComplete="new-password"
            startShown
            value={info.password}
            onChange={change('password')}
          />
          <p className="field-hint">At least 8 characters. They must choose their own when they first sign in.</p>
        </div>
      )}

      <h2 className="form-heading">What they may do</h2>
      {isMe ? (
        <p className="muted-text">
          You have the role <strong>{member.role}</strong>. Only someone else can change your role and your branches.
        </p>
      ) : (
        <>
          <SelectField
            label="Role"
            required
            options={roles
              .filter((role) => within(role) || role.id === member?.roleId)
              .map((role) => ({ value: String(role.id), label: role.name }))}
            value={info.roleId}
            onChange={change('roleId')}
          />
          <SelectField
            label="Branches"
            noEmpty
            options={[
              ...(user.allBranches ? [{ value: 'all', label: 'All branches' }] : []),
              { value: 'some', label: 'Only these branches' },
            ]}
            value={allBranches ? 'all' : 'some'}
            onChange={(value) => setAllBranches(value === 'all')}
          />
          {!allBranches && (
            <CheckList
              legend="They can only see and work in"
              items={branches.map((branch) => ({ value: branch.id, label: branch.name }))}
              chosen={branchIds}
              onChange={setBranchIds}
            />
          )}
        </>
      )}

      <div className="form-actions">
        <Link to="/hr/staff" className="btn btn-plain">
          <FontAwesomeIcon icon={faCircleArrowLeft} /> Close
        </Link>
        <button type="submit" className="btn btn-primary btn-compact" disabled={!ready}>
          {busy ? 'Please wait…' : member ? 'Update staff' : 'Add staff'}
        </button>
      </div>
    </form>
  )
}

export default StaffFormPage
