// Sign in / create account for the GTstar landing.
//
// Until this existed there was no way to make an account from "/" at all —
// AuthBar lives in the map app's control panel, dark-themed and unreachable
// from the landing. So every "sign up to keep your clip" prompt had nothing
// to point at.
//
// Wraps the same AuthContext the map uses, so an account made here is the
// same account there, keyed on the usual convention (userId = email prefix).
//
// It can be opened from anywhere via `window.dispatchEvent(new
// CustomEvent('gtstar:open-account', {detail: {reason}}))`. The submission
// flow uses that after an anonymous post, which is the moment someone has
// something to lose and is therefore worth asking.
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import DiscordPanel from './DiscordPanel.jsx'
import { discordVerifyUrl } from '../../api/discord.js'
import { Check, LogOut, User, X } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { track } from '../../firebase.js'

/** Turns Firebase's error codes into something a person can act on. */
function readableError(error) {
  const code = String(error?.code || '')
  if (code.includes('email-already-in-use')) return 'That email already has an account — sign in instead.'
  if (code.includes('invalid-email')) return 'That email address does not look right.'
  if (code.includes('weak-password')) return 'Use at least 6 characters for the password.'
  if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) {
    return 'Email or password is incorrect.'
  }
  if (code.includes('too-many-requests')) return 'Too many attempts. Wait a moment and try again.'
  if (code.includes('network')) return 'Could not reach the server. Check your connection.'
  return 'Something went wrong. Try again.'
}

function avatarColor(value) {
  let hash = 0
  for (const character of String(value)) hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  return `hsl(${hash % 360} 68% 48%)`
}

export default function AccountControl() {
  const { user, userId, login, register, logout } = useAuth()
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState('register')
  // Why the sheet opened, so the copy can speak to the moment.
  const [reason, setReason] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  // Registration is two steps now: the account, then the Discord join.
  // Kept as a step rather than a separate dialog so the second one cannot be
  // missed - the sheet stays open across it.
  const [step, setStep] = useState('form')
  const [joinedDuringOnboarding, setJoinedDuringOnboarding] = useState(false)
  const menuRef = useRef(null)

  const close = useCallback(() => {
    if (busy) return
    setOpen(false)
    setError('')
    setPassword('')
  }, [busy])

  // Opened from elsewhere — most importantly straight after an anonymous post.
  useEffect(() => {
    const onOpen = (event) => {
      setReason(event?.detail?.reason || '')
      setMode(event?.detail?.mode || 'register')
      setError('')
      setOpen(true)
    }
    window.addEventListener('gtstar:open-account', onOpen)
    return () => window.removeEventListener('gtstar:open-account', onOpen)
  }, [])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => event.key === 'Escape' && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  useEffect(() => {
    if (!menuOpen) return undefined
    const away = (event) => {
      if (!menuRef.current?.contains(event.target)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [menuOpen])

  // Close the sheet once auth actually succeeds, rather than optimistically.
  useEffect(() => {
    if (user) {
      setOpen(false)
      setPassword('')
    }
  }, [user])

  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (mode === 'register') {
        await register(email.trim(), password)
        track('gtstar_account_created', { reason })
        // Not closed on success: joining the community is part of signing up,
        // and the moment right after an account is created is the only one
        // where that ask costs nothing.
        setStep('discord')
        track('gtstar_onboarding_discord_shown', { reason })
        return
      } else {
        await login(email.trim(), password)
        track('gtstar_signed_in', { reason })
      }
    } catch (err) {
      setError(readableError(err))
    } finally {
      setBusy(false)
    }
  }

  // The Discord step of registration.
  //
  // Rendered from the signed-in branch on purpose: the account exists by the
  // time this shows, so the component would otherwise have already swapped
  // itself for the avatar and taken the sheet with it.
  //
  // There is a quiet way past it. The account is already created, so trapping
  // someone here would only produce an account they cannot use — and the
  // requirement is enforced where it actually matters, at the comment box,
  // which refuses and explains itself. A dead end here would just be a worse
  // version of the same rule.
  const discordStep =
    step === 'discord' && typeof document !== 'undefined'
      ? createPortal(
          <div className="modal-backdrop" role="presentation">
            <div
              className="submission-sheet gts-account-sheet gts-onboard-sheet"
              role="dialog"
              aria-modal="true"
              aria-labelledby="onboard-title"
            >
              <div className="sheet-heading-row">
                <h2 id="onboard-title">You&rsquo;re in. One more step.</h2>
              </div>

              <p className="sheet-copy">
                Commenting and clip feedback run through our Discord, so joining is part of
                setting up. It is where clips get watched before they hit the board.
              </p>

              <DiscordPanel placement="onboarding" compact />

              <div className="gts-onboard-actions">
                {/* Joining and proving it are two things: Discord will not tell
                    us about a membership we were never authorised to see. */}
                <a
                  className="button-3d gts-onboard-verify"
                  href={discordVerifyUrl(userId || 'anonymous')}
                  onClick={() => {
                    setJoinedDuringOnboarding(true)
                    track('gtstar_onboarding_discord_verify')
                  }}
                >
                  <Check aria-hidden="true" /> I have joined — verify me
                </a>
                <button
                  type="button"
                  className="gts-onboard-later"
                  onClick={() => {
                    setStep('form')
                    setOpen(false)
                    track('gtstar_onboarding_discord_skipped')
                  }}
                >
                  I&rsquo;ll do this later
                </button>
              </div>

              <p className="gts-onboard-note">
                You can comment once you have joined and verified.
              </p>
            </div>
          </div>,
          document.body,
        )
      : null

  if (user) {
    const initial = (userId || user.email || '?').charAt(0).toUpperCase()
    return (
      <>
      {discordStep}
      <div className="gts-account" ref={menuRef}>
        <button
          type="button"
          className="gts-avatar-button"
          style={{ background: avatarColor(userId || user.email || '') }}
          aria-label={`Signed in as ${userId}`}
          aria-expanded={menuOpen}
          title={user.email}
          onClick={() => setMenuOpen((value) => !value)}
        >
          {initial}
        </button>
        {menuOpen && (
          <div className="gts-account-menu" role="menu">
            <span className="gts-account-who">{user.email}</span>
            <button
              type="button"
              className="gts-account-signout"
              onClick={() => {
                setMenuOpen(false)
                void logout()
                track('gtstar_signed_out')
              }}
            >
              <LogOut aria-hidden="true" /> Sign out
            </button>
          </div>
        )}
      </div>
      </>
    )
  }

  return (
    <>
      <button
        type="button"
        className="header-cta button-3d button-3d-outline gts-signup-cta"
        aria-label="Sign up or sign in"
        onClick={() => {
          setReason('header')
          setMode('register')
          setOpen(true)
          track('gtstar_account_sheet_opened', { reason: 'header' })
        }}
      >
        <User aria-hidden="true" className="gts-signup-icon" />
        <span className="gts-signup-label">Sign up</span>
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="modal-backdrop"
            role="presentation"
            onMouseDown={(event) => event.target === event.currentTarget && close()}
          >
            <div
              className="submission-sheet gts-account-sheet"
              role="dialog"
              aria-modal="true"
              aria-labelledby="account-sheet-title"
              onMouseDown={(event) => event.stopPropagation()}
            >
              <div className="sheet-heading-row">
                <h2 id="account-sheet-title">
                  {mode === 'register' ? 'Create your account' : 'Welcome back'}
                </h2>
                <button className="close-button" type="button" aria-label="Close" onClick={close}>
                  <X aria-hidden="true" />
                </button>
              </div>

              {/* Says what the account is for. Without this the ask is naked. */}
              <p className="sheet-copy">
                {reason === 'posted'
                  ? 'Your clip is live. Create an account to keep it on your profile, follow its rank, and get told when people upvote it.'
                  : reason === 'upvote'
                    ? 'Upvotes decide the weekly board, so they need an account behind them — one vote per person. Takes a few seconds.'
                    : 'Keep your clips on one profile, follow how they rank, and get told when people upvote them.'}
              </p>

              <form className="video-step-form" onSubmit={submit}>
                <label htmlFor="gts-email">Email</label>
                <input
                  id="gts-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
                <label htmlFor="gts-password">Password</label>
                <input
                  id="gts-password"
                  type="password"
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  minLength={6}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
                <button className="sheet-submit-button button-3d" type="submit" disabled={busy}>
                  {busy ? 'Working…' : mode === 'register' ? 'Create account' : 'Sign in'}
                </button>
                {error && (
                  <p className="form-hint error-text" role="alert">
                    {error}
                  </p>
                )}
                <button
                  type="button"
                  className="skip-post-button"
                  onClick={() => {
                    setMode(mode === 'register' ? 'login' : 'register')
                    setError('')
                  }}
                >
                  {mode === 'register' ? 'I already have an account' : 'Create an account instead'}
                </button>
              </form>
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
