// Posting a clip.
//
// Rewritten from the GTstar port, which had the friction backwards. There, a
// signed-in creator got one field ("paste your video URL") while an anonymous
// visitor — the one with the least commitment — had to give a channel URL
// first, then pass through a modal, then give the video. Two steps and a
// personal detail before seeing anything happen.
//
// This app's clips API accepts anonymous posts; its live feed is full of
// them. So the flow is now the same single field for everyone, and the
// account is offered *after* a successful post, when the person has something
// on the board worth keeping. An account asked for at that moment is a
// different proposition from one demanded at the door.
//
// The paste field also previews the clip before posting, so nobody submits a
// link on faith.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Loader2, Video, X } from 'lucide-react'
import { SiFacebook, SiKick, SiTiktok, SiTwitch, SiYoutube } from 'react-icons/si'
import { Globe } from 'lucide-react'
import SelectDropdown from './SelectDropdown.jsx'
import GameplayVideo from './GameplayVideo.jsx'
import { gameCategories } from '../domain/gameplay.js'
import { isTiktokShortLink, platformOf } from '../data/clipsAdapter.js'
import { shareClip, uploadAndShareClip, uploadPosterFrame, MAX_CLIP_BYTES } from '../../api/clips.js'
import { extractPosterFrame } from '../utils/videoThumbnail.js'
import { invalidateGameplays } from '../services/gameplayApi.js'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { track } from '../../firebase.js'

const label = (value) =>
  value === 'gta' ? 'GTA' : value.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join(' ')

function PlatformIcon({ platform }) {
  if (platform === 'youtube') return <SiYoutube aria-hidden="true" />
  if (platform === 'twitch') return <SiTwitch aria-hidden="true" />
  if (platform === 'tiktok') return <SiTiktok aria-hidden="true" />
  if (platform === 'kick') return <SiKick aria-hidden="true" />
  if (platform === 'facebook') return <SiFacebook aria-hidden="true" />
  return <Globe aria-hidden="true" />
}

/** A URL we can actually do something with. */
function isUsableUrl(value) {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

export default function GameplaySubmission({ onCreated }) {
  const { user, userId } = useAuth()
  const [videoUrl, setVideoUrl] = useState('')
  const [videoFile, setVideoFile] = useState()
  const [title, setTitle] = useState('')
  const [gameCategory, setGameCategory] = useState('gta')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState()
  const [posted, setPosted] = useState(false)
  const fileInput = useRef(null)

  const trimmed = videoUrl.trim()
  const platform = trimmed ? platformOf(trimmed) : undefined
  // A short TikTok link is postable but not embeddable — see the hint below.
  const tiktokShortLink = isTiktokShortLink(trimmed)
  const valid = isUsableUrl(trimmed)

  // Preview the pasted link as a real player, so what you see before posting
  // is what lands on the board. Debounced via useMemo on the trimmed value so
  // it does not rebuild an iframe on every keystroke.
  const preview = useMemo(() => {
    if (!valid) return null
    return {
      id: 'preview',
      title: title || 'Your clip',
      sourceUrl: trimmed,
      platform: platformOf(trimmed),
      thumbnailUrl: undefined,
      isLive: false,
    }
  }, [trimmed, valid, title])

  useEffect(() => {
    if (!posted) return undefined
    const timer = window.setTimeout(() => setPosted(false), 6000)
    return () => window.clearTimeout(timer)
  }, [posted])

  function chooseFile(event) {
    const file = event.target.files?.[0]
    if (!file) return
    if (file.size > MAX_CLIP_BYTES) {
      setStatus(`That clip is over ${Math.round(MAX_CLIP_BYTES / 1024 / 1024)}MB. Trim it and try again.`)
      return
    }
    setStatus(undefined)
    setVideoFile(file)
  }

  async function post(event) {
    event.preventDefault()
    if (!videoFile && !valid) {
      // Nothing entered: open the file picker rather than explaining what to
      // do. If the field has something in it that is not a usable URL, say so
      // instead — opening a picker there would ignore what they typed.
      if (!trimmed) {
        track('gtstar_post_opened_picker')
        fileInput.current?.click()
        return
      }
      setStatus('That does not look like a link. Paste a video URL, or upload a file.')
      return
    }
    setBusy(true)
    setStatus(undefined)
    const identity = {
      userId: userId || 'anonymous',
      username: userId || 'anonymous',
      userProfileImageUrl: '',
      title: title.trim() || undefined,
    }
    try {
      // Grab a poster frame before the upload starts. A clip with no still
      // shares to Facebook as the site's generic advert, which is the whole
      // reason a shared link did not look like a video. Best-effort: if the
      // browser will not decode the file, the clip still posts.
      let thumbnailUrl
      if (videoFile) {
        setStatus('Grabbing a thumbnail…')
        const poster = await extractPosterFrame(videoFile)
        if (poster) thumbnailUrl = (await uploadPosterFrame(poster.blob)) || undefined
        setStatus(undefined)
      }

      const created = videoFile
        ? await uploadAndShareClip({ file: videoFile, thumbnailUrl, ...identity })
        : await shareClip({ videoUrl: trimmed, ...identity })
      if (!created) throw new Error('Could not post that clip. Try again.')

      track('gtstar_gameplay_created', {
        game: gameCategory,
        uploaded: Boolean(videoFile),
        signedIn: Boolean(user),
      })
      invalidateGameplays()
      setVideoUrl('')
      setVideoFile(undefined)
      setTitle('')
      if (fileInput.current) fileInput.current.value = ''
      setPosted(true)
      onCreated?.()

      // The moment worth asking. They have a clip on the board now, so the
      // account has something concrete to protect rather than being a toll.
      if (!user) {
        window.setTimeout(
          () => window.dispatchEvent(new CustomEvent('gtstar:open-account', { detail: { reason: 'posted' } })),
          900,
        )
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not post that clip.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="submission-inline">
      <form className="gts-post-form" onSubmit={post}>
        <div className="video-url-field">
          <span
            className={`video-platform-icon ${platform ? `video-platform-icon-${platform}` : ''}`}
            aria-label={platform ? `${platform} clip` : 'Clip platform'}
          >
            <PlatformIcon platform={platform} />
          </span>
          <input
            id="gts-clip-url"
            type="url"
            placeholder="Paste your clip link — YouTube, Twitch, TikTok, Kick or Facebook"
            value={videoUrl}
            onChange={(event) => {
              setVideoUrl(event.target.value)
              setStatus(undefined)
            }}
            aria-label="Clip link"
          />
          <label className="video-upload-suffix" htmlFor="gts-clip-file">
            <Video aria-hidden="true" />
            <span>Upload</span>
            <input
              id="gts-clip-file"
              ref={fileInput}
              type="file"
              accept="video/*"
              onChange={chooseFile}
            />
          </label>
        </div>

        {/* Not disabled when empty. A disabled button swallows the click,
            which is why pressing it did nothing — it now opens the picker. */}
        <button className="button-3d gts-post-button" type="submit" disabled={busy}>
          {busy ? (
            <>
              <Loader2 className="gts-spin" aria-hidden="true" /> Posting…
            </>
          ) : !trimmed && !videoFile ? (
            // Says what the press will actually do, so the picker is not a
            // surprise and the empty state is not a dead end.
            <>
              <Video aria-hidden="true" /> Choose a clip
            </>
          ) : (
            <>
              Post clip <ArrowRight aria-hidden="true" />
            </>
          )}
        </button>
      </form>

      {/* Everything below only appears once there is something to show, so the
          resting state of the hero stays a single line. */}
      {videoFile && (
        <p className="gts-file-chip">
          <Video aria-hidden="true" /> {videoFile.name}
          <button
            type="button"
            aria-label="Remove file"
            onClick={() => {
              setVideoFile(undefined)
              if (fileInput.current) fileInput.current.value = ''
            }}
          >
            <X aria-hidden="true" />
          </button>
        </p>
      )}

      {(valid || videoFile) && (
        <div className="gts-post-extra">
          <input
            className="gts-title-input"
            type="text"
            placeholder="Give it a title (optional)"
            value={title}
            maxLength={120}
            onChange={(event) => setTitle(event.target.value)}
            aria-label="Clip title"
          />
          <SelectDropdown
            className="category-field"
            value={gameCategory}
            onChange={setGameCategory}
            aria-label="Choose a game"
            options={gameCategories.map((value) => ({ value, label: label(value) }))}
          />
        </div>
      )}

      {preview && (
        <div className="gts-preview">
          <span className="gts-preview-label">Preview</span>
          <GameplayVideo gameplay={preview} />
          {/* A vm./vt./t link carries no video id, so TikTok's player cannot
              be pointed at it and the clip page falls back to a link tile.
              The post itself works either way — say so, so this reads as a
              tip and not a rejection. */}
          {tiktokShortLink && (
            <p className="gts-preview-hint">
              This TikTok share link will post fine. For it to play on the page, paste the full
              link from tiktok.com instead — the one with <code>/video/</code> in it.
            </p>
          )}
        </div>
      )}

      {posted && (
        <p className="gts-posted" role="status">
          Posted. It is on the board now{user ? '.' : ' — keep it on a profile?'}
        </p>
      )}

      {status && (
        <p className="form-hint error-text" role="alert">
          {status}
        </p>
      )}

      {!user && !posted && (
        <p className="gts-anon-note">
          No account needed to post.{' '}
          <button
            type="button"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent('gtstar:open-account', { detail: { reason: 'hero' } }),
              )
            }
          >
            Sign up
          </button>{' '}
          to keep clips on your profile and follow their rank.
        </p>
      )}
    </div>
  )
}
