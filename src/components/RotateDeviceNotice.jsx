// Full-screen gate shown when a phone/tablet is held upright. The map is a wide
// canvas with a clips rail beside it, so instead of stacking into a narrow
// column we ask for landscape and render the same two-pane layout as the web.
export default function RotateDeviceNotice() {
  return (
    <div className="fixed inset-0 z-[3000] flex flex-col items-center justify-center gap-6 bg-slate-950 px-8 text-center text-slate-100">
      {/* Phone outline that tips onto its side, hinting at the gesture. */}
      <div className="animate-rotate-hint" aria-hidden="true">
        <svg viewBox="0 0 64 104" className="h-28 w-auto" fill="none">
          <rect
            x="2"
            y="2"
            width="60"
            height="100"
            rx="10"
            className="fill-slate-900 stroke-cyan-400"
            strokeWidth="3"
          />
          <rect x="24" y="8" width="16" height="3" rx="1.5" className="fill-cyan-400/60" />
          <rect x="22" y="92" width="20" height="3" rx="1.5" className="fill-cyan-400/60" />
        </svg>
      </div>

      <div className="space-y-2">
        <h1 className="text-xl font-black">
          Rotate your device
          <span className="ml-2 align-middle text-[10px] font-semibold uppercase tracking-widest text-cyan-400">
            landscape only
          </span>
        </h1>
        <p className="mx-auto max-w-sm text-sm leading-relaxed text-slate-400">
          The GTA 6 map opens in landscape so you get the full-width map and the clips
          feed side by side, exactly like the desktop view.
        </p>
        <p className="text-xs text-slate-500">
          Nothing happening? Turn off screen rotation lock in your control centre.
        </p>
      </div>
    </div>
  )
}
