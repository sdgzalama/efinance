import { faCircleArrowLeft } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { apiPost, apiPut, errorMessage } from '../api'
import Breadcrumb from '../components/Breadcrumb'
import { SelectField, TextField } from '../components/Field'
import GroupMemberDialog from '../components/GroupMemberDialog'
import GroupMembers from '../components/GroupMembers'
import PageMessage from '../components/PageMessage'
import SuggestField from '../components/SuggestField'
import { useToast } from '../components/toast-context'
import { money, todayIso } from '../format'
import { useApi } from '../hooks'
import type { Borrower, Group, GroupDetails, LoanOptions, User } from '../types'

type Props = { user: User; branchId: number | null }

// eFinance's Add Group screen: Group Details on the left, the members on the right.
//   #/grouploans/new      create; afterwards it becomes the edit address below, so members can be added
//   #/grouploans/3/edit   update the details and add members
function GroupFormPage(props: Props) {
  const { id } = useParams()
  // key: each group (and a new one) starts fresh, never with another group's answer.
  return <GroupForm key={id ?? 'new'} id={id} {...props} />
}

function GroupForm({ id, user, branchId }: Props & { id: string | undefined }) {
  const { data, error, reload } = useApi<GroupDetails>(id ? `/api/groups/${id}` : null)
  const { data: options, error: optionsError, reload: reloadOptions } = useApi<LoanOptions>('/api/loans/options')
  const [adding, setAdding] = useState(false) // the "Add members" pop-up is open
  const group = data?.group ?? null

  let body
  if (error) body = <PageMessage text={error} onRetry={reload} />
  else if (optionsError) body = <PageMessage text={optionsError} onRetry={reloadOptions} />
  else if (!options || (id && !data)) body = <PageMessage text="Loading…" />
  else {
    body = (
      <div className="group-form-grid">
        <DetailsForm group={group} user={user} branchId={branchId} options={options} onSaved={reload} />

        <section aria-label="Members">
          <div className="group-members-head">
            <h2 className="form-heading">Members</h2>
            <button
              type="button"
              className="btn btn-primary btn-compact"
              disabled={group === null}
              onClick={() => setAdding(true)}
            >
              Add members
            </button>
          </div>
          {data ? (
            <GroupMembers members={data.members} />
          ) : (
            <p className="muted-text tab-empty">Create the group first, then add its members here.</p>
          )}
          {adding && group && <GroupMemberDialog group={group} onClose={() => setAdding(false)} onAdded={reload} />}
        </section>
      </div>
    )
  }

  return (
    <div className="page-band">
      <div className="page-container">
        <Breadcrumb title={id ? 'Edit Group' : 'Add Group'} />
        <div className="card form-card">{body}</div>
      </div>
    </div>
  )
}

type DetailsFormProps = Props & { group: Group | null; options: LoanOptions; onSaved: () => void }

// The "Group Details" boxes: CREATE GROUP for a new group, UPDATE GROUP DETAILS for an existing one.
function DetailsForm({ group, user, branchId, options, onSaved }: DetailsFormProps) {
  const navigate = useNavigate()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState(() => ({
    name: group?.name ?? '',
    leaderName: group?.leaderName ?? '',
    phone: group?.phone ?? '',
    address: group?.address ?? '',
    loanAmount: group ? money(group.loanAmount) : '', // 2,000,000.00; the server accepts the commas
    interestRate: group && group.interestRate !== null ? String(group.interestRate) : '',
    disbursementDate: group?.disbursementDate ?? todayIso(),
    // A new group starts with you as its loan officer.
    officerId: String(group?.officerId ?? (options.officers.some((o) => o.id === user.id) ? user.id : '')),
  }))
  const change = (name: keyof typeof info) => (value: string) => setInfo((current) => ({ ...current, [name]: value }))

  const ready =
    info.name.trim() !== '' &&
    info.leaderName.trim() !== '' &&
    info.loanAmount.trim() !== '' &&
    info.disbursementDate !== '' &&
    info.officerId !== '' &&
    (group !== null || branchId !== null) &&
    !busy

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!ready) return
    setBusy(true)
    try {
      if (group) {
        await apiPut(`/api/groups/${group.id}`, info)
        toast.success('Group updated')
        onSaved()
        setBusy(false)
      } else {
        const created = await apiPost<{ group: Group }>('/api/groups', { ...info, branchId })
        toast.success('Group created. Now add its members')
        navigate(`/grouploans/${created.group.id}/edit`, { replace: true })
      }
    } catch (error) {
      toast.error(errorMessage(error))
      setBusy(false)
    }
  }

  return (
    <form className="form-fields group-details" onSubmit={(event) => void save(event)}>
      <h2 className="form-heading">Group Details</h2>
      <TextField
        label="Group name"
        required
        maxLength={150}
        placeholder="Group name"
        value={info.name}
        onChange={change('name')}
      />
      <SuggestField<Borrower>
        label="Group Leader"
        required
        placeholder="Group Leader"
        maxLength={150}
        value={info.leaderName}
        onChange={change('leaderName')}
        // A borrower as leader: their phone and address are filled in too.
        onPick={(borrower) =>
          setInfo((current) => ({
            ...current,
            leaderName: borrower.fullName,
            phone: borrower.phone ?? current.phone,
            address: borrower.address1 ?? current.address,
          }))
        }
        path={(search) => `/api/borrowers?limit=20&search=${encodeURIComponent(search)}`}
        listKey="borrowers"
        itemName={(borrower) => borrower.fullName}
        itemDetail={(borrower) => borrower.clientId}
        emptyText="No borrower with this name. You can still use it"
      />
      <TextField
        label="Phone"
        type="tel"
        maxLength={20}
        placeholder="Phone number"
        value={info.phone}
        onChange={change('phone')}
      />
      <TextField label="Address" maxLength={255} placeholder="Address" value={info.address} onChange={change('address')} />
      <TextField
        label="Group Loan Amount"
        required
        inputMode="decimal"
        maxLength={20}
        placeholder="Enter amount"
        value={info.loanAmount}
        onChange={change('loanAmount')}
      />
      <TextField
        label="Group Loan Interest Rate (%)"
        inputMode="decimal"
        maxLength={8}
        placeholder="Enter interest rate"
        value={info.interestRate}
        onChange={change('interestRate')}
      />
      <TextField
        label="Disbursement Date"
        type="date"
        required
        value={info.disbursementDate}
        onChange={change('disbursementDate')}
      />
      <SelectField
        label="Loan Officer"
        required
        noEmpty={info.officerId !== ''}
        options={options.officers.map((o) => ({ value: String(o.id), label: o.name }))}
        value={info.officerId}
        onChange={change('officerId')}
      />
      <div className="form-actions">
        <Link to={group ? `/grouploans/${group.id}` : '/grouploans'} className="btn btn-plain">
          <FontAwesomeIcon icon={faCircleArrowLeft} /> Close
        </Link>
        <button type="submit" className="btn btn-primary btn-compact" disabled={!ready}>
          {busy ? 'Please wait…' : group ? 'Update group details' : 'Create group'}
        </button>
      </div>
    </form>
  )
}

export default GroupFormPage
