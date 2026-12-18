type Props = {
  text: string
  onRetry?: () => void // shows a "Try again" button (used after an error)
}

// A short centred message where a screen's content would be: "Loading…", an error, "No borrowers found".
function PageMessage({ text, onRetry }: Props) {
  return (
    <div className="page-message" role={onRetry ? 'alert' : 'status'}>
      <p>{text}</p>
      {onRetry && (
        <button type="button" className="btn btn-small" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  )
}

export default PageMessage
