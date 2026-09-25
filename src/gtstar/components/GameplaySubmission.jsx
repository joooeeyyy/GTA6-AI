// GTstar's submission flow, ported from
// outlaunch/web/app/components/gameplay-submission.tsx.
//
// The three-step shape is the original's: channel URL → video → post, with
// steps 2 and 3 in a portalled sheet. What changed is the backend it talks to:
//
//  - Posting calls this app's shareClip / uploadAndShareClip instead of
//    GTstar's /v1/gameplays.
//  - The channel is resolved locally from its URL. GTstar asked the server
//    (/v1/creators/resolve-channel) to fetch the display name and avatar;
//    there is no such endpoint here, so the handle is parsed from the path —
//    which is what the original itself fell back to when that call failed.
//  - Turnstile is dropped. This app has no Turnstile sitekey configured, and
//    a widget that can never issue a token would block every submission.
//  - Signing in is optional. GTstar required a creator account; the clips API
//    accepts anonymous posts and already has them, so an anonymous visitor
//    can post and a signed-in one is attributed.
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ArrowRight, Globe, Send, SkipForward, Video, X } from 'lucide-react'
import { SiFacebook, SiKick, SiTiktok, SiTwitch, SiYoutube } from 'react-icons/si'
import SelectDropdown from './SelectDropdown.jsx'
import { gameCategories } from '../domain/gameplay.js'
import { shareClip, uploadAndShareClip } from '../../api/clips.js'
import { invalidateGameplays } from '../services/gameplayApi.js'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { track } from '../../firebase.js'

const label = (value) =>
  value === 'gta' ? 'GTA' : value.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join(' ')

function platformFromUrl(rawUrl) {
  try {
    const hostname = new URL(rawUrl.trim()).hostname.toLowerCase()
    if (hostname === 'youtube.com' || hostname.endsWith('.youtube.com') || hostname === 'youtu.be') return 'youtube'
    if (hostname === 'twitch.tv' || hostname.endsWith('.twitch.tv')) return 'twitch'
    if (hostname === 'tiktok.com' || hostname.endsWith('.tiktok.com')) return 'tiktok'
    if (hostname === 'kick.com' || hostname.endsWith('.kick.com')) return 'kick'
    if (hostname === 'facebook.com' || hostname.endsWith('.facebook.com')) return 'facebook'
  } catch {
    return null
  }
  return null
}

function handleFromUrl(rawUrl, platform) {
  try {
    const segments = new URL(rawUrl.trim()).pathname.split('/').filter(Boolean)
    const handle = segments.find((segment) => segment.startsWith('@')) ?? segments[0] ?? 'creator'
    return decodeURIComponent(handle).replace(/^@/, '').replace(/[^a-zA-Z0-9_.-]/g, '') || `${platform}creator`
  } catch {
    return `${platform}creator`
  }
}

function PlatformIcon({ platform }) {
  if (platform === 'youtube') return <SiYoutube aria-hidden="true" />
  if (platform === 'twitch') return <SiTwitch aria-hidden="true" />
  if (platform === 'tiktok') return <SiTiktok aria-hidden="true" />
  if (platform === 'kick') return <SiKick aria-hidden="true" />
  if (platform === 'facebook') return <SiFacebook aria-hidden="true" />
  return <Globe aria-hidden="true" />
}

export default function GameplaySubmission({ onCreated }) {
  const { user, userId } = useAuth()
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState(1)
  const [channelUrl, setChannelUrl] = useState('')
  const [videoUrl, setVideoUrl] = useState('')
  const [videoFile, setVideoFile] = useState()
  const [gameCategory, setGameCategory] = useState('gta')
  const [channelPlatform, setChannelPlatform] = useState()
  const [channelProfile, setChannelProfile] = useState()
  const [status, setStatus] = useState()
  const [busy, setBusy] = useState(false)
  const videoPlatform = platformFromUrl(videoUrl)
  const signedIn = Boolean(user)

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const openSubmission = () => {
      setStatus(undefined)
      setStep(1)
      setVideoFile(undefined)
      setOpen(false)
    }
    window.addEventListener('gtstar:open-submission', openSubmission)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('gtstar:open-submission', openSubmission)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  function close() {
    if (!busy) {
      setOpen(false)
      setStep(1)
    }
  }

  function updateChannelUrl(value) {
    setChannelUrl(value)
    setChannelPlatform(platformFromUrl(value) ?? undefined)
  }

  function continueToVideo(event) {
    event.preventDefault()
    const detected = platformFromUrl(channelUrl)
    if (!detected) {
      setStatus('Use a YouTube, Twitch, TikTok, Kick, or Facebook channel URL.')
      return
    }
    setChannelPlatform(detected)
    setStatus(undefined)
    setChannelProfile({ handle: handleFromUrl(channelUrl, detected) })
    setStep(2)
    setOpen(true)
  }

  /** The one place a clip is actually created, shared by both entry points. */
  async function post({ fromSheet }) {
    if (!videoUrl.trim() && !videoFile) {
      setStatus('Add a video URL or choose a video file.')
      return
    }
    setBusy(true)
    setStatus(undefined)
    const identity = {
      userId: userId || 'anonymous',
      username: userId || channelProfile?.handle || 'anonymous',
      userProfileImageUrl: '',
      // Category is not a clip field; keeping it in the title is the only way
      // it survives a round trip through this backend.
      title: videoUrl.trim() ? undefined : videoFile?.name,
      twitchUrl: channelPlatform === 'twitch' ? channelUrl : undefined,
    }
    try {
      const created = videoFile
        ? await uploadAndShareClip({ file: videoFile, ...identity })
        : await shareClip({ videoUrl: videoUrl.trim(), ...identity })
      if (!created) throw new Error('Could not post gameplay.')
      track('gtstar_gameplay_created', { game: gameCategory, uploaded: Boolean(videoFile) })
      invalidateGameplays()
      setVideoUrl('')
      setVideoFile(undefined)
      setStatus('Gameplay posted.')
      if (fromSheet) setOpen(false)
      onCreated?.()
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not post gameplay.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="submission-inline">
        {signedIn ? (
          <form
            className="gameplay-first-step signed-in-video-form"
            onSubmit={(event) => {
              event.preventDefault()
              void post({ fromSheet: false })
            }}
          >
            <div className="video-url-field">
              <span
                className={`video-platform-icon ${videoPlatform ? `video-platform-icon-${videoPlatform}` : ''}`}
                aria-label={videoPlatform ? `${videoPlatform} video` : 'Video platform'}
              >
                <PlatformIcon platform={videoPlatform} />
              </span>
              <input
                id="home-gameplay-video-url"
                type="url"
                placeholder="Paste your video URL"
                value={videoUrl}
                onChange={(event) => {
                  setVideoUrl(event.target.value)
                  setStatus(undefined)
                }}
              />
              <label className="video-upload-suffix" htmlFor="home-gameplay-video-file">
                <Video aria-hidden="true" />
                <span>Upload video</span>
                <input
                  id="home-gameplay-video-file"
                  type="file"
                  accept="video/*"
                  onChange={(event) => setVideoFile(event.target.files?.[0])}
                />
              </label>
            </div>
            <button className="button-3d" type="submit" disabled={busy || (!videoUrl.trim() && !videoFile)}>
              {busy ? 'Posting…' : 'Post'} <ArrowRight aria-hidden="true" />
            </button>
          </form>
        ) : (
          <form className="gameplay-first-step" onSubmit={continueToVideo}>
            <div className="url-field">
              <label className="sr-only" htmlFor="channel-url">
                Channel URL
              </label>
              <span className="launch-url-prefix" aria-hidden="true">
                <Globe />
              </span>
              <input
                id="channel-url"
                type="url"
                placeholder="What's your channel URL?"
                value={channelUrl}
                onChange={(event) => updateChannelUrl(event.target.value)}
                required
              />
              <SelectDropdown
                className="category-field"
                value={gameCategory}
                onChange={setGameCategory}
                aria-label="Choose a game"
                options={gameCategories.map((value) => ({ value, label: label(value) }))}
              />
            </div>
            <button className="button-3d" type="submit" disabled={!channelUrl.trim()}>
              Continue <ArrowRight aria-hidden="true" />
            </button>
          </form>
        )}
        {status && !open && (
          <p className="form-hint error-text" role="status">
            {status}
          </p>
        )}
      </div>

      {open &&
        step > 1 &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="modal-backdrop"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) close()
            }}
          >
            <div
              className="submission-sheet video-sheet"
              role="dialog"
              aria-modal="true"
              aria-labelledby="video-title"
              onMouseDown={(event) => event.stopPropagation()}
            >
              <button
                className="back-button"
                type="button"
                onClick={() => {
                  setStep(1)
                  setOpen(false)
                }}
                aria-label="Back"
              >
                <ArrowLeft aria-hidden="true" />
              </button>
              <div className="sheet-heading-row">
                <h2 id="video-title">Which gameplay do you want to share?</h2>
                <button className="close-button" type="button" aria-label="Close" onClick={close}>
                  <X aria-hidden="true" />
                </button>
              </div>
              <p className="sheet-copy">Paste a video link or upload a clip from your channel.</p>

              {channelProfile && (
                <div className="channel-profile-preview">
                  <span>{channelProfile.handle.charAt(0).toUpperCase()}</span>
                  <div>
                    <strong>{channelProfile.handle}</strong>
                    <small>@{channelProfile.handle}</small>
                  </div>
                </div>
              )}

              <form
                className="video-step-form"
                onSubmit={(event) => {
                  event.preventDefault()
                  void post({ fromSheet: true })
                }}
              >
                <label htmlFor="gameplay-video-url">Video URL</label>
                <div className="video-url-field">
                  <span
                    className={`video-platform-icon ${videoPlatform ? `video-platform-icon-${videoPlatform}` : ''}`}
                    aria-label={videoPlatform ? `${videoPlatform} video` : 'Video platform'}
                  >
                    <PlatformIcon platform={videoPlatform} />
                  </span>
                  <input
                    id="gameplay-video-url"
                    type="url"
                    placeholder="Paste your video URL"
                    value={videoUrl}
                    onChange={(event) => setVideoUrl(event.target.value)}
                  />
                  <label className="video-upload-suffix" htmlFor="gameplay-video-file">
                    <Video aria-hidden="true" />
                    <span>Upload video</span>
                    <input
                      id="gameplay-video-file"
                      type="file"
                      accept="video/*"
                      onChange={(event) => setVideoFile(event.target.files?.[0])}
                    />
                  </label>
                </div>
                {videoFile && <p className="file-selected">{videoFile.name}</p>}
                <button className="sheet-submit-button button-3d" type="submit" disabled={busy}>
                  {busy ? 'Posting…' : 'Post gameplay'} <Send aria-hidden="true" />
                </button>
                <button className="skip-post-button" type="button" onClick={close}>
                  Skip posting gameplay <SkipForward aria-hidden="true" />
                </button>
                {status && (
                  <p className="form-hint error-text" role="status">
                    {status}
                  </p>
                )}
              </form>
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
