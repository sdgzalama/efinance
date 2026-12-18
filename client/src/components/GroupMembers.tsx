import { faCircleUser } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { money } from '../format'
import type { GroupMember } from '../types'

type Props = {
  members: GroupMember[]
  actions?: (member: GroupMember) => ReactNode // buttons after a member (used on the group's page)
}

// The members of a group, each with their running loan in it, and the total underneath.
// Shown on Add/Edit Group and on the group's page.
function GroupMembers({ members, actions }: Props) {
  if (members.length === 0) return <p className="muted-text tab-empty">No members yet</p>
  const total = members.reduce((sum, member) => sum + member.loanAmount, 0)
  return (
    <>
      <ul className="member-list">
        {members.map((member) => (
          <li key={member.id} className="member">
            <FontAwesomeIcon icon={faCircleUser} className="member-avatar" aria-hidden />
            <div className="member-text">
              <Link to={`/borrowers/${member.id}`}>{member.fullName}</Link>
              <span>Phone: {member.phone ?? '—'}</span>
            </div>
            {actions && <div className="member-actions">{actions(member)}</div>}
            <span className="member-amount">{member.loanAmount > 0 ? money(member.loanAmount) : 'No loan'}</span>
          </li>
        ))}
      </ul>
      <p className="member-total">
        <span>Total ({members.length})</span>
        <span>{money(total)}</span>
      </p>
    </>
  )
}

export default GroupMembers
