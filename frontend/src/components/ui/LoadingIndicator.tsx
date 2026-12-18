export function LoadingIndicator({ label = 'Loading', fullPage = false }: { label?: string; fullPage?: boolean }) {
  return (
    <div role="status" className={fullPage ? 'loading-indicator loading-indicator-page' : 'loading-indicator'}>
      <span className="loading-indicator-mark" aria-hidden="true"><span /></span>
      <span>{label}…</span>
    </div>
  )
}
