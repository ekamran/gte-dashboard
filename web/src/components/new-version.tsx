import { ChevronDown, RefreshCw } from 'lucide-react'
import { Fragment, useEffect, useId, useState } from 'react'
import { VERSION } from '@/components/site-header'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { VERSION_CHECK_MS, createVersionWatcher, pageBuild, type Notice } from '@/lib/version'
import { cn } from '@/lib/utils'

/** Changelog items are Markdown lines: show `code` spans, the rest as plain text. */
function Inline({ text }: { text: string }) {
  return text.split('`').map((part, i) => (i % 2 ? <code key={i} className="rounded bg-muted px-1 font-mono text-[0.85em]">{part}</code> : <Fragment key={i}>{part}</Fragment>))
}

/**
 * Bottom-right notice after a deploy: this tab runs an old build. It asks GET /api/version when
 * the tab comes back to the front and every 10 minutes. "What changed" lists, inside the card, the
 * changelog entries of the releases this tab does not have. It has no close button on purpose:
 * an old tab must not stay old. The Vite dev server has no build ID, so it never shows there.
 */
export function NewVersion() {
  const [release, setRelease] = useState<Notice | null>(null)
  const [open, setOpen] = useState(false)
  const listId = useId()

  useEffect(() => {
    const own = pageBuild([...document.scripts].map((s) => s.src))
    if (!own) return
    const w = createVersionWatcher({
      own,
      ownVersion: VERSION,
      fetch: async () => (await api.version()).body,
      now: Date.now,
      onChange: setRelease,
    })
    const check = () => { if (document.visibilityState === 'visible') void w.check() }
    const timer = setInterval(check, VERSION_CHECK_MS)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [])

  if (!release) return null
  return (
    <div role="status" className="fixed right-4 bottom-4 z-50 flex max-h-[calc(100svh-6rem)] w-[calc(100vw-2rem)] max-w-sm flex-col rounded-lg border bg-popover p-4 text-popover-foreground shadow-lg">
      <p className="font-medium">A new version of the dashboard is available</p>
      <p className="mt-1 text-sm text-muted-foreground">
        {release.bumped ? `Version ${release.version}. Refresh the page to get it.` : 'Refresh the page to get the latest changes.'}
      </p>
      {open && (
        <div id={listId} className="mt-3 -mr-2 min-h-0 overflow-y-auto border-t pt-3 pr-2 text-sm">
          {release.missed.map((r) => (
            <section key={r.version} className="mb-3 last:mb-0">
              <h3 className="font-medium">{r.version} <span className="font-normal text-muted-foreground">· {r.date}</span></h3>
              {r.sections.map((s) => (
                <div key={s.title} className="mt-1">
                  <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{s.title}</p>
                  <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
                    {s.items.map((it, i) => <li key={i}><Inline text={it} /></li>)}
                  </ul>
                </div>
              ))}
            </section>
          ))}
        </div>
      )}
      <div className="mt-3 flex gap-2">
        <Button size="sm" onClick={() => location.reload()}><RefreshCw aria-hidden="true" />Refresh</Button>
        {release.missed.length > 0 && (
          <Button size="sm" variant="outline" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((o) => !o)}>
            What changed<ChevronDown aria-hidden="true" className={cn('transition-transform', open && 'rotate-180')} />
          </Button>
        )}
      </div>
    </div>
  )
}
