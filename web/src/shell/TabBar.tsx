import { useEffect, type ReactNode } from 'react'
import { useStore } from '../store.ts'
import { isIosApp } from '../lib/server.ts'
import { allModules } from './registry.ts'
import { enabledModules } from './modules.ts'

/**
 * The phone's tab bar: the four places crew go between all night, one tap
 * each, with search set apart. Everything else (channels, the other
 * modules, Hold for help, you) stays in the drawer, so the drawer button
 * stays in every header.
 *
 * It floats, in glass, only where the phone draws its own bars that way:
 * the iPhone app, or crewbox added to an iPhone's home screen. In the
 * Android app it is docked and solid, as Material 3 Expressive draws it,
 * and in a phone's browser tab it is docked under the browser's own bar
 * (design system 0.23.0, docs/apple.md). Above 900px the sidebar is on
 * screen and there is no bar.
 */

/** The destinations, in order, when the box has them enabled. */
const TABS: { id: string; label: string; icon: ReactNode }[] = [
  {
    id: 'chat',
    label: 'Chat',
    icon: <path d="M5 5h14v10H10l-4 4v-4H5z" />,
  },
  {
    id: 'schedule',
    label: 'Running',
    icon: (
      <>
        <path d="M9 6h11M9 12h11M9 18h11" />
        <circle cx="4.5" cy="6" r="1.2" />
        <circle cx="4.5" cy="12" r="1.2" />
        <circle cx="4.5" cy="18" r="1.2" />
      </>
    ),
  },
  {
    id: 'cues',
    label: 'Cues',
    icon: (
      <>
        <circle cx="12" cy="10" r="5.5" />
        <path d="M9.5 18h5M10.5 21h3" />
      </>
    ),
  },
  {
    id: 'incident',
    label: 'Show log',
    icon: (
      <>
        <path d="M6 3.5h9l3 3v14H6z" />
        <path d="M9 10h6M9 14h6M9 18h3" />
      </>
    ),
  },
]

/** Floating with glass where the phone's own bars float; docked elsewhere. */
function barStyle(): 'float' | 'dock' {
  if (isIosApp()) return 'float'
  const nav = navigator as Navigator & { standalone?: boolean }
  return nav.standalone === true ? 'float' : 'dock'
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  )
}

export default function TabBar() {
  const enabledIds = useStore((s) => s.config.modules)
  const activeModuleId = useStore((s) => s.activeModuleId)
  const activeChannelId = useStore((s) => s.activeChannelId)
  const channels = useStore((s) => s.channels)
  const searchOpen = useStore((s) => s.searchOpen)
  const setSearchOpen = useStore((s) => s.setSearchOpen)
  const setActiveModule = useStore((s) => s.setActiveModule)
  const setActiveChannel = useStore((s) => s.setActiveChannel)

  const enabled = new Set(enabledModules(allModules, enabledIds).map((m) => m.id))
  // Chat is always there: it is the default view, not a module a box turns off.
  const tabs = TABS.filter((t) => t.id === 'chat' || enabled.has(t.id))
  // One string, so a new message elsewhere re-renders the bar only when a
  // count it shows has moved.
  const counts = useStore((s) =>
    tabs.map((t) => allModules.find((m) => m.id === t.id)?.unreadCount?.(s) ?? 0).join(',')
  )
  const unread = counts.split(',').map(Number)

  const shown = tabs.length > 1
  const current = activeModuleId ?? 'chat'
  // Glass goes only over reading views. Over a plot, a sheet or a video wall
  // the bar docks, solid, so it never sits on the work itself.
  const reading = TABS.some((t) => t.id === current)
  useEffect(() => {
    const root = document.documentElement
    if (shown) root.dataset.bar = reading ? barStyle() : 'dock'
    else delete root.dataset.bar
    return () => {
      delete root.dataset.bar
    }
  }, [shown, reading])

  if (!shown) return null

  const openChat = () => {
    const id =
      (activeChannelId && channels[activeChannelId] && !channels[activeChannelId].retired
        ? activeChannelId
        : Object.values(channels).find((c) => !c.retired && c.kind !== 'dm')?.id) ?? null
    if (id) setActiveChannel(id)
  }

  return (
    <nav className="tab-bar" aria-label="Places">
      <div className="tab-bar-pill">
        {tabs.map((tab, i) => {
          const here = current === tab.id
          return (
            <button
              key={tab.id}
              className="tab-bar-item"
              aria-current={here ? 'page' : undefined}
              onClick={() => (tab.id === 'chat' ? openChat() : setActiveModule(tab.id))}
            >
              <Icon>{tab.icon}</Icon>
              <span>{tab.label}</span>
              {unread[i] > 0 && (
                <span className="badge tab-bar-badge" aria-label={`${unread[i]} unread`}>
                  {unread[i] > 99 ? '99+' : unread[i]}
                </span>
              )}
            </button>
          )
        })}
      </div>
      <button
        className="tab-bar-apart"
        aria-label="Search"
        aria-expanded={searchOpen}
        onClick={() => setSearchOpen(!searchOpen)}
      >
        <Icon>
          <circle cx="11" cy="11" r="6.5" />
          <path d="m16 16 4.5 4.5" />
        </Icon>
      </button>
    </nav>
  )
}
