import { faIdCard } from '@fortawesome/free-solid-svg-icons'
import Breadcrumb from '../components/Breadcrumb'
import TileMenu, { type Tile } from '../components/TileMenu'
import type { User } from '../types'

const TILES: Tile[] = [
  { label: 'Staff', icon: faIdCard, to: '/hr/staff', needs: ['hr.view', 'staff.save'] },
]

// H Resource (#/hr): the way to its screens on phones, which have no top menu.
function HrPage({ user }: { user: User }) {
  return (
    <div className="page-band">
      <div className="page-container">
        <Breadcrumb title="H Resource" />
        <TileMenu label="H Resource" tiles={TILES} user={user} />
      </div>
    </div>
  )
}

export default HrPage
