import { faAngleRight, faHouse } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Link } from 'react-router'

type Props = {
  title: string // the screen's name, after "Home ›"
  small?: boolean // eFinance shows some titles (e.g. "Borrowers Details") small and plain
}

// "🏠 Home › Dashboard" at the top of a screen. Tapping Home goes back to the tiles.
function Breadcrumb({ title, small = false }: Props) {
  return (
    <div className="breadcrumb">
      <Link to="/home" className="breadcrumb-home">
        <FontAwesomeIcon icon={faHouse} /> Home
      </Link>
      <FontAwesomeIcon icon={faAngleRight} className="breadcrumb-separator" />
      <h1 className={small ? 'breadcrumb-title is-small' : 'breadcrumb-title'}>{title}</h1>
    </div>
  )
}

export default Breadcrumb
