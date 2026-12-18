import type { IconDefinition } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Link } from 'react-router'
import { can, type Permission } from '../permissions'
import type { User } from '../types'

// One tile: its label, its icon, the address it opens, and what someone must be allowed to do to
// see it (none = everyone; more than one = any of them).
export type Tile = { label: string; icon: IconDefinition; to: string; needs?: Permission[] }

// Big tiles that each open a screen: Home and H Resource. Tiles that wouldn't work for this person
// are left out.
function TileMenu({ label, tiles, user }: { label: string; tiles: Tile[]; user: User }) {
  return (
    <nav className="home-tiles" aria-label={label}>
      {tiles
        .filter((tile) => !tile.needs || can(user, ...tile.needs))
        .map((tile) => (
          <Link key={tile.label} to={tile.to} className="home-tile">
            <span className="home-tile-icon">
              <FontAwesomeIcon icon={tile.icon} />
            </span>
            {tile.label}
          </Link>
        ))}
    </nav>
  )
}

export default TileMenu
