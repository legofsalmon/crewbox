import { useEffect, useState } from 'react'
import { channelLabel, useStore } from '../store.ts'
import { classifyLatency, LATENCY_LABELS } from '../lib/quality.ts'
import { isFiltering, NO_FILTER, type MessageFilter } from '../lib/messageFilter.ts'
import MessageList from './MessageList.tsx'
import MessageFilterBar from './MessageFilterBar.tsx'
import Composer from './Composer.tsx'
import SignalBars from './SignalBars.tsx'
import DrawerButton from '../shell/DrawerButton.tsx'
import { OnAirSlot } from './OnAirBar.tsx'
import AlertLevelMenu from './AlertLevelMenu.tsx'
import { MAX_LISTEN } from '../lib/voice-state.ts'

export default function ChannelView({ channelId }: { channelId: string }) {
  const channel = useStore((s) => s.channels[channelId])
  const users = useStore((s) => s.users)
  const me = useStore((s) => s.me)
  const online = useStore((s) => s.online)
  const setSearchOpen = useStore((s) => s.setSearchOpen)
  const voice = useStore((s) => s.voice)
  const voiceEnabled = useStore((s) => s.config.voiceEnabled)
  const joinVoice = useStore((s) => s.joinVoice)
  const leaveVoice = useStore((s) => s.leaveVoice)
  const listenVoice = useStore((s) => s.listenVoice)
  const stopListening = useStore((s) => s.stopListening)
  const latencyMs = useStore((s) => s.latencyMs)
  const connection = useStore((s) => s.connection)

  // The bar is off by default — it costs a row of a phone screen, and most of
  // the time you want the transcript, not a control panel. Switching channels
  // puts it away again: a filter left on from another channel reads as an
  // empty channel, which is exactly the wrong thing to think during a show.
  const [filterOpen, setFilterOpen] = useState(false)
  const [filter, setFilter] = useState<MessageFilter>(NO_FILTER)
  useEffect(() => {
    setFilterOpen(false)
    setFilter(NO_FILTER)
  }, [channelId])

  if (!channel) return <div className="empty-state">Channel not found</div>

  const label = channelLabel(channel, users, me?.id)
  const otherId = channel.kind === 'dm' ? channel.memberIds?.find((id) => id !== me?.id) : undefined
  const onlineCount = Object.values(online).filter(Boolean).length

  return (
    <div className="channel-view">
      <header className="channel-head">
        <DrawerButton />
        <div className="channel-title">
          <h2>
            {channel.kind === 'dm' ? (
              <>
                <span className={`presence-dot ${otherId && online[otherId] ? 'on' : ''}`} />{' '}
                {label}
              </>
            ) : (
              <>
                <span className="row-hash">#</span> {label}
              </>
            )}
          </h2>
          {channel.kind === 'public' && (
            <span className="channel-topic">{channel.topic || `${onlineCount} online`}</span>
          )}
        </div>
        {connection === 'online' && latencyMs !== null && classifyLatency(latencyMs) !== 'good' && (
          <span
            className="weak-signal"
            title={LATENCY_LABELS[classifyLatency(latencyMs)]}
            aria-label={LATENCY_LABELS[classifyLatency(latencyMs)]}
          >
            <SignalBars quality={classifyLatency(latencyMs)} />
            <span className="weak-signal-ms">{latencyMs} ms</span>
          </span>
        )}
        <AlertLevelMenu channelId={channelId} name={label} dm={channel.kind === 'dm'} />
        {voiceEnabled && (
          <button
            className={`icon-btn voice-btn ${voice.channelId === channelId ? 'voice-active' : ''}`}
            aria-label={voice.channelId === channelId ? 'Leave voice' : 'Join voice intercom'}
            title={voice.channelId === channelId ? 'Leave voice' : 'Join voice intercom'}
            onClick={() => {
              if (voice.channelId === channelId) void leaveVoice()
              else void joinVoice(channelId)
            }}
          >
            <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden>
              <path
                d="M4 13a8 8 0 0 1 16 0M4 13v4a2 2 0 0 0 2 2h1v-6H6a2 2 0 0 0-2 2zm16 0v4a2 2 0 0 1-2 2h-1v-6h1a2 2 0 0 1 2 2z"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
        {/* Party line: hear this channel as well as the one you talk on.
            Only while on voice somewhere else, because a channel heard rides
            on the talk channel's call (lib/voice.ts). */}
        {voiceEnabled && voice.channelId !== null && voice.channelId !== channelId && (
          <ListenButton
            hearing={voice.listening.some((l) => l.channelId === channelId)}
            full={voice.listening.length >= MAX_LISTEN}
            onListen={() => void listenVoice(channelId)}
            onStop={() => stopListening(channelId)}
          />
        )}
        <button
          className={`icon-btn filter-btn ${isFiltering(filter) ? 'filter-on' : ''}`}
          aria-label={filterOpen ? 'Hide message filter' : 'Filter messages'}
          aria-pressed={filterOpen}
          title="Filter messages"
          onClick={() => {
            // Putting the bar away clears the filter with it. A hidden filter
            // still hiding messages looks like a channel that lost its history.
            if (filterOpen) setFilter(NO_FILTER)
            setFilterOpen(!filterOpen)
          }}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
            <path
              d="M4 5h16l-6.2 7.2V18l-3.6 2v-7.8z"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        <button
          className="icon-btn search-btn"
          aria-label="Search messages"
          title="Search (⌘K)"
          onClick={() => setSearchOpen(true)}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
            <circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="m15.5 15.5 5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </header>
      <OnAirSlot />
      {filterOpen && (
        <MessageFilterBar channelId={channelId} filter={filter} onChange={setFilter} />
      )}
      <MessageList channelId={channelId} filter={filter} />
      <TypingLine channelId={channelId} />
      <Composer
        channelId={channelId}
        placeholder={`Message ${channel.kind === 'dm' ? label : `#${label}`}`}
      />
    </div>
  )
}

function TypingLine({ channelId }: { channelId: string }) {
  const typing = useStore((s) => s.typing[channelId])
  const users = useStore((s) => s.users)
  const [, tick] = useState(0)

  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [])

  const now = Date.now()
  const names = Object.entries(typing ?? {})
    .filter(([, until]) => until > now)
    .map(([userId]) => users[userId]?.name)
    .filter((name): name is string => Boolean(name))

  return (
    <div className="typing-line" aria-live="polite">
      {names.length > 0 &&
        (names.length === 1 ? `${names[0]} is typing…` : `${names.join(', ')} are typing…`)}
    </div>
  )
}

/**
 * One name, its state in `aria-pressed` (the system's toggle), and a hover
 * that says the gesture. At the cap it stays focusable and says why it will
 * not, rather than going dead (`aria-disabled`, not `disabled`).
 */
function ListenButton({
  hearing,
  full,
  onListen,
  onStop,
}: {
  hearing: boolean
  full: boolean
  onListen: () => void
  onStop: () => void
}) {
  const blocked = full && !hearing
  return (
    <button
      className="icon-btn listen-btn"
      aria-label="Listen to this channel"
      aria-pressed={hearing}
      aria-disabled={blocked || undefined}
      title={
        hearing
          ? 'Hearing this channel too: click to stop'
          : blocked
            ? `You can hear ${MAX_LISTEN} other channels at most: stop one first`
            : 'Hear this channel too, and keep talking where you are'
      }
      onClick={() => {
        if (hearing) onStop()
        else if (!blocked) onListen()
      }}
    >
      <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden>
        <path
          d="M7 10a5 5 0 0 1 10 0c0 3-3 4-3 7a3 3 0 0 1-5.5 1.6M10 10a2 2 0 0 1 4 0"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  )
}
