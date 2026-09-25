// The notification tray.
//
// Reads the backend's ordinary `notifications` collection — the same one
// NotificationService writes to — so this is a real tray, not a test-only
// widget. Simulated-viewer runs from the QA feature (see
// BackEndMatrend/GTA6_QA_SIMULATED_VIEWERS.md) land here like any other
// notification and are distinguished only by their labels:
//
//   isTest        -> a persistent "Test" badge, which stays after the run ends
//   sessionActive -> "Test session—viewer activity is simulated." while live
//
// Those two are the whole reason a simulated view cannot be mistaken for a
// real one, so they are rendered unconditionally from the document rather
// than behind any client-side switch.
//
// Read-mostly: the only field this writes is `isRead`. Counts are written by
// the backend inside a transaction and cannot be moved from a browser.
import { useEffect, useMemo, useRef, useState } from 'react'
import { collection, doc, onSnapshot, query, updateDoc, where } from 'firebase/firestore'
import { Bell } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { db } from '../../firebase.js'
import { useAuth } from '../../contexts/AuthContext.jsx'

// FirebaseCollections on the backend appends "-dev" when the Spring profile is
// dev, so point this at the same place the API is writing to.
const COLLECTION = import.meta.env?.VITE_NOTIFICATIONS_COLLECTION || 'notifications'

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

export default function NotificationsTray() {
  // recipientId is the email prefix, matching the app-wide convention the
  // backend documents on GTA6VideoController ("userId is the email prefix").
  const { userId } = useAuth()
  const navigate = useNavigate()
  const [items, setItems] = useState([])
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
        // Newest first. Sorted client-side so the query needs no composite index.
        rows.sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0))
        setItems(rows)
      },
      // A rules denial or missing index must not take the header down with it.
      () => setItems([]),
    )
  }, [userId])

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

  // Counts documents, not increments. A grouped item whose count has risen ten
  // times is still one unread item — which is exactly what the spec requires.
  const unread = useMemo(() => items.filter((item) => !item.isRead).length, [items])

  if (!userId || items.length === 0) return null

  const openItem = async (item) => {
    setOpen(false)
    if (!item.isRead) {
      try {
        await updateDoc(doc(db, COLLECTION, item.id), { isRead: true })
      } catch {
        /* Rules may forbid it; the navigation below still happens. */
      }
    }
    navigate('/')
  }

  return (
    <div className="gts-notif" ref={panelRef}>
      <button
        type="button"
        className="gts-notif-trigger"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Bell aria-hidden="true" />
        {unread > 0 && <span className="gts-notif-badge">{unread}</span>}
      </button>

      {open && (
        <div className="gts-notif-panel" role="dialog" aria-label="Notifications">
          <header className="gts-notif-head">Notifications</header>
          {items.slice(0, 20).map((item) => (
            <button
              type="button"
              key={item.id}
              className={`gts-notif-item ${item.isRead ? '' : 'is-unread'}`}
              onClick={() => void openItem(item)}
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
        </div>
      )}
    </div>
  )
}
