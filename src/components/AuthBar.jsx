import { useState } from 'react'
import { useAuth } from '../contexts/AuthContext'

// Compact account widget for the control panel. Signed out → a "Sign in" button
// that opens an email/password modal for a local profile (src/offline/localAuth.js).
// Signed in → shows the userId and a sign-out button. Progress is stored per
// profile in this browser.
//
// variant="panel" stacks full width inside the sidebar; variant="bar" sits inline
// in the desktop top bar.
export default function AuthBar({ variant = 'panel' }) {
  const inBar = variant === 'bar'
  const { user, userId, loading, login, register, logout } = useAuth()
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState('login') // 'login' | 'register'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    if (busy) return
    setError('')
    setBusy(true)
    try {
      if (mode === 'login') await login(email, password)
      else await register(email, password)
      setOpen(false)
      setEmail('')
      setPassword('')
    } catch (err) {
      setError(err?.message || 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return <div className={`text-xs text-slate-500 ${inBar ? '' : 'mt-3'}`}>Checking sign-in…</div>
  }

  if (user) {
    return (
      <div
        className={`flex items-center gap-3 rounded-lg bg-slate-800/70 px-3 py-2 text-xs ${
          inBar ? '' : 'mt-3 justify-between'
        }`}
      >
        <span className="text-slate-300">
          Synced as <span className="font-bold text-cyan-300">{userId}</span>
        </span>
        <button
          onClick={logout}
          className="font-bold text-slate-400 hover:text-slate-200"
        >
          Sign out
        </button>
      </div>
    )
  }

  return (
    <>
      <button
        onClick={() => { setOpen(true); setError('') }}
        className={`rounded-lg bg-gradient-to-r from-cyan-500 to-fuchsia-500 px-3 py-2 text-xs font-bold text-white shadow hover:opacity-90 ${
          inBar ? 'whitespace-nowrap' : 'mt-3 w-full'
        }`}
      >
        {inBar ? 'Sign in' : 'Sign in to sync progress'}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/60 p-4"
          onClick={() => setOpen(false)}
        >
          <form
            onSubmit={submit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-slate-900 p-5 text-slate-100 shadow-2xl ring-1 ring-white/10"
          >
            <h2 className="text-lg font-black">
              {mode === 'login' ? 'Sign in' : 'Create account'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              A local profile on this device — progress is saved in this browser, nothing is sent online.
            </p>

            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email"
              className="mt-4 w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
            />
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
              className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
            />

            {error && <p className="mt-2 text-xs font-semibold text-rose-400">{error}</p>}

            <button
              type="submit"
              disabled={busy}
              className="mt-4 w-full rounded-lg bg-gradient-to-r from-cyan-500 to-fuchsia-500 px-3 py-2 text-sm font-bold text-white shadow hover:opacity-90 disabled:opacity-50"
            >
              {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
            </button>

            <button
              type="button"
              onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError('') }}
              className="mt-3 w-full text-center text-xs text-slate-400 hover:text-slate-200"
            >
              {mode === 'login'
                ? "No account? Create one"
                : 'Already have an account? Sign in'}
            </button>
          </form>
        </div>
      )}
    </>
  )
}
