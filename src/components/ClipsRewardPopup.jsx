import { useEffect, useRef, useState } from 'react'
import { track } from '../firebase.js'

const STEPS = [
  {
    icon: '🎮',
    title: 'Post your clip',
    body: 'Drop your best GTA 6 moment — upload it or paste a Twitch, YouTube or Streamable link.',
  },
  {
    icon: '🔥',
    title: 'Collect upvotes',
    body: 'Players vote on what they actually want to watch. Every upvote pushes your clip up the feed.',
  },
  {
    icon: '📈',
    title: 'Get way more eyes on it',
    body: 'Upvoted clips ride to the top of the feed and the map rail, in front of every player on the site — and your Twitch link rides up with them.',
  },
  {
    icon: '💸',
    title: 'Rank up, get paid',
    body: 'Climb the creator leaderboard and earn payouts on the quality upvotes your clips pull in.',
  },
]

// Marks the advert as watched. Scoped to the advert only — the popup itself
// still shows on every visit, by design.
const AD_SEEN_KEY = 'gta6_ad_seen'

/**
 * The creator-rewards pitch: vote → rank → get paid.
 *
 * Mounted by App on every page load, over the landing map — it is the first
 * thing a visitor sees, on every visit, not a once-per-device thing. The card
 * takes focus on open so Escape works without a click first, and `onShare`
 * jumps straight to the share-a-clip form so the primary button is the action
 * it's selling rather than a dead "OK".
 */
export default function ClipsRewardPopup({ onClose, onShare }) {
  const cardRef = useRef(null)
  const videoRef = useRef(null)
  const [playing, setPlaying] = useState(false)

  // The advert is a first-visit thing, unlike the popup around it: a returning
  // reader has already watched it, and on a phone its 16:9 box costs ~200px of
  // height above the button — the same height the copy below was deliberately
  // trimmed to save. Read once at mount so it can't appear and vanish midway.
  const [showAd] = useState(() => {
    try {
      return !localStorage.getItem(AD_SEEN_KEY)
    } catch {
      return true // Private mode or storage blocked: show it rather than throw.
    }
  })

  useEffect(() => {
    track('gta6_rewards_popup_shown')
    cardRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!showAd) return
    try {
      localStorage.setItem(AD_SEEN_KEY, '1')
    } catch {
      // Worst case the advert shows again next visit. Not worth handling.
    }
  }, [showAd])

  // Nothing streams until the reader asks for it: `preload="none"` behind the
  // poster means an untouched advert costs one JPEG rather than 3.4MB racing
  // the map tiles behind the card. The tap doubles as the gesture that lets it
  // play with sound, which a muted autoplay could never do.
  const play = () => {
    setPlaying(true)
    videoRef.current?.play().catch(() => {})
    track('gta6_rewards_popup_video_play')
  }

  const dismiss = (how) => {
    track('gta6_rewards_popup_dismissed', { how })
    onClose()
  }

  const share = () => {
    track('gta6_rewards_popup_cta')
    onShare()
  }

  // No scrim on the backdrop: the site behind stays fully visible, so this reads
  // as a card sitting on the page rather than a black wall over it. The card
  // itself stays opaque — that's what keeps the copy legible against a busy map.
  // The layer still fills the viewport, so a tap anywhere outside dismisses.
  return (
    <div
      onClick={() => dismiss('backdrop')}
      onKeyDown={(e) => e.key === 'Escape' && dismiss('escape')}
      className="fixed inset-0 z-[2100] overflow-y-auto overscroll-contain"
    >
      {/* Scrolling and centring have to be split across two elements. Centring
          the card directly in the scroll container clips its top once the card
          is taller than the viewport — which it is on a phone — and the close
          button goes with it. Here the scroller only scrolls, and this inner
          box grows to the card's full height (min-h-full), so short cards sit
          centred and tall ones start at the top and scroll cleanly. */}
      <div className="flex min-h-full items-center justify-center p-4">
        <div
          ref={cardRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="rewards-popup-title"
          tabIndex={-1}
          onClick={(e) => e.stopPropagation()}
          className="animate-pop-in relative w-full max-w-lg overflow-hidden rounded-3xl bg-slate-950 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)] outline-none ring-1 ring-white/10"
        >
          {/* Drifting colour wash. Sits behind everything and eats no clicks. */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <div className="animate-aurora absolute -inset-1/2 bg-[radial-gradient(circle_at_30%_30%,rgba(34,211,238,0.28),transparent_55%),radial-gradient(circle_at_70%_60%,rgba(232,121,249,0.3),transparent_55%)]" />
          </div>

          {/* Hairline gradient edge — a ring-1 alone reads flat against the wash. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-3xl ring-1 ring-inset ring-white/15"
          />

          <button
            onClick={() => dismiss('close')}
            aria-label="Close"
            className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-slate-950/60 text-sm font-bold text-slate-300 backdrop-blur transition hover:bg-slate-950/80 hover:text-white"
          >
            ✕
          </button>

          {/* The fanbase advert, full-bleed across the top of the card: a
              poster frame until tapped, then the clip with sound and native
              controls. playsInline keeps iOS Safari from yanking it into its
              own fullscreen player, and the aspect box reserves the 16:9 slot
              up front so the copy below never jumps. */}
          {showAd && (
            <div className="relative aspect-video w-full overflow-hidden bg-black">
              <video
                ref={videoRef}
                src="/mygtastar-ad.mp4"
                poster="/mygtastar-ad-poster.jpg"
                preload="none"
                playsInline
                controls={playing}
                onEnded={() => setPlaying(false)}
                className="h-full w-full object-cover"
              />

              {/* Both of these go once the clip is running — the fade would
                  wash out the picture and the button would sit on top of the
                  native controls. */}
              {!playing && (
                <>
                  {/* Fades the poster into the card so the headline below
                      doesn't sit against a hard cut edge. */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-slate-950 to-transparent"
                  />

                  <button
                    onClick={play}
                    aria-label="Play the MyGTAStar advert"
                    className="group absolute inset-0 flex items-center justify-center bg-slate-950/30 transition hover:bg-slate-950/10"
                  >
                    <span className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-950/70 pl-1 text-2xl text-white ring-1 ring-white/25 backdrop-blur transition group-hover:scale-110 group-hover:bg-slate-950/90">
                      &#9654;
                    </span>
                  </button>
                </>
              )}
            </div>
          )}

          {/* Tighter metrics below `sm`: on a phone this card is the whole
              screen, and every row trimmed is a row the reader doesn't scroll
              past to reach the button. The popup renders outside the rotated
              stage, so `sm:` here reads the true device width — unlike inside
              the stage, where it would see the phone's 390px and never fire. */}
          <div className="relative px-5 pb-5 pt-6 sm:px-8 sm:pb-8 sm:pt-7">
            {/* Headline block, with a sheen sweeping across it. overflow-hidden
                keeps the sweep inside the block instead of over the buttons. */}
            <div className="relative overflow-hidden rounded-2xl">
              <div
                aria-hidden="true"
                className="animate-sheen pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 bg-gradient-to-r from-transparent via-white/10 to-transparent"
              />

              <span className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-cyan-500/20 to-fuchsia-500/20 px-3 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-cyan-300 ring-1 ring-cyan-400/30">
                <span className="relative flex h-1.5 w-1.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan-400 opacity-75" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-cyan-400" />
                </span>
                New — creator rewards
              </span>

              <h2
                id="rewards-popup-title"
                className="mt-2.5 text-[1.7rem] font-black leading-[1.08] tracking-tight text-white sm:mt-3 sm:text-4xl"
              >
                Get voted.
                <br />
                <span className="bg-gradient-to-r from-cyan-300 via-sky-300 to-fuchsia-400 bg-clip-text text-transparent">
                  Get ranked. Get paid.
                </span>
              </h2>

              <p className="mt-2.5 text-[13px] leading-relaxed text-slate-300 sm:mt-3 sm:text-sm">
                Your gaming clips now earn. The community votes on every clip and the best ones
                climb the rankings — so you get seen by far more players, and quality upvotes turn
                into real payouts for the creators behind them.
              </p>
            </div>

            <ol className="mt-4 space-y-2 sm:mt-5 sm:space-y-2.5">
              {STEPS.map((step, i) => (
                <li
                  key={step.title}
                  className="flex items-start gap-2.5 rounded-2xl bg-white/[0.04] p-2.5 ring-1 ring-white/10 transition hover:bg-white/[0.07] sm:gap-3 sm:p-3"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500/25 to-fuchsia-500/25 text-base ring-1 ring-white/10 sm:h-9 sm:w-9 sm:text-lg">
                    {step.icon}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white">
                      <span className="mr-1.5 text-[11px] font-black text-fuchsia-400">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      {step.title}
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-400">{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>

            {/* The honest caveat, in the popup rather than a page nobody opens:
                vote-buying is the obvious way to game a paid-upvote system. */}
            <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-500 sm:mt-4">
              <span aria-hidden="true">🛡</span>
              <span>
                Only genuine upvotes from real players count. Bought, botted or traded votes earn
                nothing and cost you your rank.
              </span>
            </p>

            <div className="mt-4 flex flex-col-reverse gap-2 sm:mt-5 sm:flex-row">
              <button
                onClick={() => dismiss('later')}
                className="rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-bold text-slate-300 transition hover:bg-slate-800 sm:flex-1 sm:py-3"
              >
                Maybe later
              </button>
              <button
                onClick={share}
                className="rounded-xl bg-gradient-to-r from-cyan-500 to-fuchsia-500 px-4 py-3 text-sm font-black text-white shadow-lg shadow-fuchsia-500/20 transition hover:opacity-90 sm:flex-[1.4]"
              >
                Share a clip → start earning
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
