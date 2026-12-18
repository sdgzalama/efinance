// Small cartoon person (hair, face, blue shirt) shown next to the user name in the top bar,
// like the picture in the eFinance system. Drawn here so it needs no image file.
function UserAvatar() {
  return (
    <svg className="app-user-avatar" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
      <path d="M4 31c0-6.6 5.4-11 12-11s12 4.4 12 11z" fill="#7fb0e0" />
      <circle cx="16" cy="12.5" r="7" fill="#f7c9a5" />
      <path d="M9 12C9 7.3 12.1 4.5 16 4.5s7 2.8 7 7.5c-1.6-2-4-3-7-3s-5.4 1-7 3z" fill="#c98a2e" />
    </svg>
  )
}

export default UserAvatar
