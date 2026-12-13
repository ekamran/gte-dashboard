import { AlertTriangle } from 'lucide-react'
import { AppSidebar } from '@/components/app-sidebar'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { NewVersion } from '@/components/new-version'
import { SiteHeader } from '@/components/site-header'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { useDashboard, type View } from '@/hooks/use-dashboard'
import { resumeText } from '@/lib/logic'
import { CoreView } from '@/views/core'
import { LinksView } from '@/views/links'
import { OverviewView } from '@/views/overview'
import { QueueView } from '@/views/queue'
import { RequestsView } from '@/views/requests'
import { TopView } from '@/views/top'

const TITLES: Record<View, string> = {
  overview: 'Overview', core: 'Projects', requests: 'Open requests', plugins: 'Plugins', themes: 'Themes', top: 'Top 500', links: 'Links & tools',
}

export default function App() {
  const d = useDashboard()
  const { ui, status } = d
  const paused = d.pausedUntil
  const view: View = ui.locale || ui.view === 'links' ? ui.view : 'overview'
  return (
    // shadcn sidebar-16 layout: a full-width sticky header, the sidebar and the page below it.
    <SidebarProvider className="flex flex-col [--header-height:--spacing(14)]">
      <SiteHeader d={d} title={TITLES[view]} locale={status ? `${status.locale.name}${status.locale.wpLocale ? ` (${status.locale.wpLocale})` : ''}` : null} />
      <div className="flex flex-1">
        <AppSidebar d={d} />
        <SidebarInset>
          <main className="flex flex-col gap-4 p-4 md:p-6">
            <h1 className="font-medium md:hidden">{TITLES[view]}{status && <span className="text-sm font-normal text-muted-foreground"> · {status.locale.name}</span>}</h1>
            {d.error && <Alert variant="destructive"><AlertTriangle aria-hidden="true" /><AlertDescription>{d.error}</AlertDescription></Alert>}
            {d.readOnly && d.stoppedAt !== null && (
              <Alert>
                <AlertTriangle aria-hidden="true" />
                <AlertTitle>Refresh stopped: no new data</AlertTitle>
                <AlertDescription>
                  <p>
                    translate.wordpress.org limited the requests of this dashboard several times today, so the dashboard stopped every
                    request to it on its own. {resumeText(d.resumeAt, d.now(), (t) => new Date(t).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}
                  </p>
                  <p>Until then you see the last saved data. The update times show how old it is. Thank you for your patience.</p>
                </AlertDescription>
              </Alert>
            )}
            {d.readOnly && d.stoppedAt === null && (
              <Alert>
                <AlertTriangle aria-hidden="true" />
                <AlertTitle>Read-only for now: no new data</AlertTitle>
                <AlertDescription>
                  <p>
                    translate.wordpress.org limited the requests of this dashboard. We respect its limits, so we stopped every request to
                    it, refresh buttons and the nightly update included. We are reaching out to WordPress.org to find a way to get the
                    data that works for them.
                  </p>
                  <p>Until then you see the last saved data. The update times show how old it is. Thank you for your patience.</p>
                </AlertDescription>
              </Alert>
            )}
            {paused && (
              <Alert><AlertTriangle aria-hidden="true" /><AlertDescription>translate.wordpress.org asked us to slow down. Refresh resumes at {new Date(paused).toLocaleTimeString()}.</AlertDescription></Alert>
            )}
            {view === 'overview' && <OverviewView d={d} />}
            {view === 'core' && <CoreView d={d} />}
            {view === 'requests' && <RequestsView d={d} />}
            {view === 'plugins' && <QueueView d={d} type="plugins" />}
            {view === 'themes' && <QueueView d={d} type="themes" />}
            {view === 'top' && <TopView d={d} />}
            {view === 'links' && <LinksView d={d} />}
            <p className="pt-4 text-xs text-muted-foreground">
              Data from <a target="_blank" rel="noreferrer" className="underline underline-offset-4" href="https://translate.wordpress.org/">translate.wordpress.org</a> and the <a target="_blank" rel="noreferrer" className="underline underline-offset-4" href="https://make.wordpress.org/polyglots/">Polyglots</a> site.
              Waiting = suggestions to review.
            </p>
          </main>
        </SidebarInset>
      </div>
      <NewVersion />
    </SidebarProvider>
  )
}
