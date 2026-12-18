import { useState } from 'react'
import { apiPut, errorMessage } from '../api'
import type { Borrower, Group } from '../types'
import Dialog from './Dialog'
import SuggestField from './SuggestField'
import { useToast } from './toast-context'

type Props = {
  borrower: Borrower
  onClose: () => void
  onSaved: () => void // load the profile again
}

// "Assign Group" on the borrower profile: search a group of the borrower's branch and join it.
// A borrower is in one group at a time; the server refuses while their group loan is running.
function AssignGroupDialog({ borrower, onClose, onSaved }: Props) {
  const toast = useToast()
  const [text, setText] = useState('')
  const [group, setGroup] = useState<Group | null>(null) // set only by picking one from the list
  const [busy, setBusy] = useState(false)

  async function save(groupId: number | null) {
    setBusy(true)
    try {
      await apiPut(`/api/borrowers/${borrower.id}/group`, { groupId })
      toast.success(groupId === null ? 'Removed from the group' : 'Group assigned')
      onSaved()
      onClose()
    } catch (error) {
      toast.error(errorMessage(error))
      setBusy(false)
    }
  }

  return (
    <Dialog title="Assign Group" onClose={() => !busy && onClose()}>
      <div className="dialog-body is-roomy">
        <p className="dialog-text">
          {borrower.groupName ? (
            <>
              <strong>{borrower.fullName}</strong> is in <strong>{borrower.groupName}</strong>. Choose another group to
              move them.
            </>
          ) : (
            <>
              Choose the group <strong>{borrower.fullName}</strong> joins.
            </>
          )}
        </p>
        <SuggestField<Group>
          label="Group Name"
          required
          placeholder="Type here to search"
          value={text}
          onChange={(value) => {
            setText(value)
            setGroup(null) // the text no longer matches the picked group
          }}
          onPick={(picked) => {
            setGroup(picked)
            setText(picked.name)
          }}
          path={(search) => `/api/groups?limit=20&branchId=${borrower.branchId}&search=${encodeURIComponent(search)}`}
          listKey="groups"
          itemName={(item) => item.name}
          itemDetail={(item) => item.groupNumber}
          emptyText="No groups found"
        />
        {group && (
          <p className="dialog-text">
            Group Leader: <strong>{group.leaderName}</strong>
          </p>
        )}
      </div>
      <div className="dialog-actions">
        {borrower.groupId !== null && (
          <button type="button" className="btn-link dialog-aside" disabled={busy} onClick={() => void save(null)}>
            Remove from group
          </button>
        )}
        <button type="button" className="btn btn-plain" disabled={busy} onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          className="btn btn-primary btn-compact"
          disabled={busy || group === null || group.id === borrower.groupId}
          onClick={() => group && void save(group.id)}
        >
          {busy ? 'Please wait…' : 'Submit'}
        </button>
      </div>
    </Dialog>
  )
}

export default AssignGroupDialog
