import { faCircleUser } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'

// The dotted photo frame with a grey person, as in eFinance. Real photos come with Attachments.
function PhotoBox() {
  return (
    <div className="photo-box" role="img" aria-label="No photo yet">
      <div className="photo-box-inner">
        <FontAwesomeIcon icon={faCircleUser} className="photo-box-avatar" />
      </div>
    </div>
  )
}

export default PhotoBox
