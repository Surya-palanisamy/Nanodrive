import { type LucideIcon } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'

type MenuProps = {
  x: number
  y: number
  type: 'file' | 'folder'
  name: string
  icon: ReactNode
  description: string
  onClose: () => void
  children: ReactNode
}

export function ActionMenu({ x, y, type, name, icon, description, onClose, children }: MenuProps) {
  const menuRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const menu = menuRef.current!
    const trigger = document.activeElement
    function position() {
      // Mobile menus use the full available width and stay anchored to the bottom.
      const mobile = window.innerWidth < 640
      menu.style.left = mobile ? '' : Math.max(12, Math.min(x, window.innerWidth - menu.offsetWidth - 12)) + 'px'
      menu.style.top = mobile ? '' : Math.max(12, Math.min(y, window.innerHeight - menu.offsetHeight - 12)) + 'px'
    }
    position()
    menu.querySelector('button')?.focus({ preventScroll: true })
    window.addEventListener('resize', position)
    return () => {
      window.removeEventListener('resize', position)
      if (trigger instanceof HTMLElement && menu.contains(document.activeElement)) trigger.focus({ preventScroll: true })
    }
  }, [x, y])

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault()
      onClose()
      return
    }
    const items = Array.from(event.currentTarget.querySelectorAll('button'))
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    let next: number
    switch (event.key) {
      case 'ArrowDown': next = (index + 1) % items.length; break
      case 'ArrowUp': next = (index + items.length - 1) % items.length; break
      case 'Home': next = 0; break
      case 'End': next = items.length - 1; break
      default: return
    }
    event.preventDefault()
    items[next].focus()
  }

  return createPortal(
    <>
      <button
        type="button"
        tabIndex={-1}
        className="fixed inset-0 z-50 cursor-default bg-slate-950/30 sm:bg-transparent"
        aria-label={`Close ${type} menu`}
        onClick={onClose}
        onContextMenu={(event) => { event.preventDefault(); onClose() }}
      />
      <div
        role="menu"
        aria-label={`Actions for ${name}`}
        ref={menuRef}
        onKeyDown={handleKey}
        onClick={(event) => { if ((event.target as Element).closest('button')) onClose() }}
        className="popover-surface fixed inset-x-3 bottom-3 z-50 max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain rounded-2xl p-1.5 shadow-xl shadow-slate-950/15 sm:inset-auto sm:w-64"
      >
        <div className="mb-1.5 flex items-center gap-3 border-b border-[var(--card-border)] px-2.5 py-2.5">
          {icon}
          <div className="min-w-0">
            <p title={name} className="truncate text-sm font-semibold">{name}</p>
            <p title={description} className="mt-0.5 truncate text-xs text-slate-500">{description}</p>
          </div>
        </div>
        {children}
      </div>
    </>,
    document.body,
  )
}

export function MenuItem({ icon: Icon, label, onClick, danger }: { icon: LucideIcon; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      onClick={onClick}
      className={cn(
        'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium transition-colors sm:min-h-9',
        danger
          ? 'text-red-600 hover:bg-red-500/10 focus-visible:bg-red-500/10 dark:text-red-400'
          : 'hover:bg-indigo-500/10 focus-visible:bg-indigo-500/10',
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      {label}
    </button>
  )
}

export function MenuDivider() {
  return <div role="separator" className="mx-2 my-1.5 h-px bg-[var(--card-border)]" />
}
