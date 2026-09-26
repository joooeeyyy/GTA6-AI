// The notification tray, on both layouts.
//
// Two sources, kept visibly distinct:
//
//   - Announcements from GTstar (data/announcements.js) — product news, always
//     present, badged "GTstar" so nobody reads a platform message as
//     something another person did.
//   - Real per-user events from the backend's `notifications` collection,
//     which is where simulated-viewer QA runs land too. Those carry their own
//     Test badge (see BackEndMatrend/GTA6_QA_SIMULATED_VIEWERS.md).
//
// The bell now renders unconditionally. Previously it returned null when a
// user had no notifications, which meant the control was simply absent for
// almost everyone — there was no affordance to discover.
//
// Read-mostly: the only field this writes is `isRead` on a real notification.
// Counts and bodies are written by the backend inside a transaction.
import { useEffect, useMemo, useRef, useState } from 'react'
import { collection, doc, onSnapshot, query, updateDoc, where } from 'firebase/firestore'
import { Bell, MessageSquare, Sparkles, X } from 'lucide-react'
import { SiFacebook, SiTiktok } from 'react-icons/si'
import { FaDiscord } from 'react-icons/fa6'
import { Link, useNavigate } from 'react-router-dom'
import { db } from '../../firebase.js'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { DISCORD_INVITE } from '../../config/community.js'
import { ANNOUNCEMENTS } from '../data/announcements.js'
import { track } from '../../firebase.js'

const COLLECTION = import.meta.env?.VITE_NOTIFICATIONS_COLLECTION || 'notifications'
const READ_ANNOUNCEMENTS_KEY = 'gtstar.readAnnouncements.v1'

/** The backend stores `timestamp` as a string of epoch millis. */
function timeAgo(value) {
  const ms = Number(value)
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const seconds = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (seconds < 60) return 'just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

function loadReadAnnouncements() {
  try {
    return new Set(JSON.parse(localStorage.getItem(READ_ANNOUNCEMENTS_KEY)) || [])
  } catch {
    return new Set()
  }
}

/** Announcements have no server-side read state, so it lives on the device. */
function markAnnouncementRead(id, current) {
  const next = new Set(current)
  next.add(id)
  try {
    localStorage.setItem(READ_ANNOUNCEMENTS_KEY, JSON.stringify([...next]))
  } catch {
    /* Private mode — it will show as unread again. */
  }
  return next
}

function AnnouncementIcon({ icon }) {
  if (icon === 'discord') return <FaDiscord aria-hidden="true" />
  if (icon === 'social') {
    return (
      <span className="gts-notif-social">
        <SiTiktok aria-hidden="true" />
        <SiFacebook aria-hidden="true" />
      </span>
    )
  }
  return <Sparkles aria-hidden="true" />
}

export default function NotificationsTray() {
  const { userId } = useAuth()
  const navigate = useNavigate()
  const [items, setItems] = useState([])
  const [readAnnouncements, setReadAnnouncements] = useState(loadReadAnnouncements)
  const [open, setOpen] = useState(false)
  const panelRef = useRef(null)

  useEffect(() => {
    if (!userId) {
      setItems([])
      return undefined
    }
    const q = query(collection(db, COLLECTION), where('recipientId', '==', userId))
    return onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
        rows.sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0))
        setItems(rows)
      },
      // A rules denial or missing index must not take the header down.
      () => setItems([]),
    )
  }, [userId])

  // The alert toast asks the tray to open when tapped.
  useEffect(() => {
    const onRequest = () => {
      setOpen(true)
      track('gtstar_notifications_opened', { via: 'alert' })
    }
    window.addEventListener('gtstar:open-notifications', onRequest)
    return () => window.removeEventListener('gtstar:open-notifications', onRequest)
  }, [])

  useEffect(() => {
    if (!open) return undefined
    const onClickAway = (event) => {
      if (!panelRef.current?.contains(event.target)) setOpen(false)
    }
    const onKey = (event) => event.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onClickAway)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClickAway)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const unreadAnnouncements = ANNOUNCEMENTS.filter((a) => !readAnnouncements.has(a.id))
  // Counts documents and announcements, not increments. A grouped item whose
  // count has risen ten times is still one unread thing.
  const unread = useMemo(
    () => items.filter((item) => !item.isRead).length + unreadAnnouncements.length,
    [items, unreadAnnouncements.length],
  )

  const openReal = async (item) => {
    setOpen(false)
    if (!item.isRead) {
      try {
        await updateDoc(doc(db, COLLECTION, item.id), { isRead: true })
      } catch {
        /* Rules may forbid it; the navigation still happens. */
      }
    }
    navigate('/')
  }

  const openAnnouncement = (announcement) => {
    setReadAnnouncements((current) => markAnnouncementRead(announcement.id, current))
    track('gtstar_announcement_click', { id: announcement.id })
    setOpen(false)
    if (announcement.external === 'discord') {
      if (DISCORD_INVITE) window.open(DISCORD_INVITE, '_blank', 'noopener,noreferrer')
      return
    }
    if (announcement.to) navigate(announcement.to)
  }

  return (
    <div className="gts-notif" ref={panelRef}>
      <button
        type="button"
        className="gts-notif-trigger"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value)
          if (!open) track('gtstar_notifications_opened', { unread })
        }}
      >
        <Bell aria-hidden="true" />
        {unread > 0 && <span className="gts-notif-badge">{unread}</span>}
      </button>

      {open && (
        <div className="gts-notif-panel" role="dialog" aria-label="Notifications">
          <header className="gts-notif-head">
            <span>
              <MessageSquare aria-hidden="true" />
              Notifications
            </span>
            <button type="button" className="gts-notif-close" aria-label="Close" onClick={() => setOpen(false)}>
              <X aria-hidden="true" />
            </button>
          </header>

          <div className="gts-notif-scroll">
            {/* GTstar's own messages, always present and always labelled. */}
            {ANNOUNCEMENTS.map((announcement) => (
              <button
                type="button"
                key={announcement.id}
                className={`gts-announce gts-announce-${announcement.tone} ${
                  readAnnouncements.has(announcement.id) ? '' : 'is-unread'
                }`}
                onClick={() => openAnnouncement(announcement)}
              >
                <span className="gts-announce-icon">
                  <AnnouncementIcon icon={announcement.icon} />
                </span>
                <span className="gts-announce-body">
                  <span className="gts-announce-top">
                    <strong>{announcement.title}</strong>
                    <em>GTstar</em>
                  </span>
                  <span className="gts-announce-text">{announcement.body}</span>
                  <span className="gts-announce-cta">{announcement.actionLabel} →</span>
                </span>
              </button>
            ))}

            {/* Real per-user events. */}
            {items.slice(0, 20).map((item) => (
              <button
                type="button"
                key={item.id}
                className={`gts-notif-item ${item.isRead ? '' : 'is-unread'}`}
                onClick={() => void openReal(item)}
              >
                <span className="gts-notif-row">
                  <span className="gts-notif-body">{item.message || item.title}</span>
                  {/* Not tied to sessionActive: the badge outlives the run. */}
                  {item.isTest && <span className="gts-notif-test">Test</span>}
                </span>
                {item.isTest && item.sessionActive && (
                  <span className="gts-notif-sim">Test session—viewer activity is simulated.</span>
                )}
                <span className="gts-notif-time">{timeAgo(item.timestamp)}</span>
              </button>
            ))}

            {!userId && (
              <p className="gts-notif-signed-out">
                <Link to="/" onClick={() => window.dispatchEvent(new CustomEvent('gtstar:open-account'))}>
                  Sign in
                </Link>{' '}
                to get told when your clips are upvoted.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
