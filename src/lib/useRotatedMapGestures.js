import { useEffect } from 'react'

// Map gestures for the rotated stage (see lib/stage.js).
//
// Browsers project touch movement into a transformed element's own coordinate
// space, so native scrolling inside the rotated stage already behaves correctly.
// react-zoom-pan-pinch does not: it applies raw clientX/clientY deltas straight
// to the content's translate, so under a quarter turn a drag pans the map at
// ninety degrees to the finger. This replaces its touch handling with the same
// gestures expressed in stage coordinates.
//
// Screen → stage, for a stage rotated a quarter turn clockwise and scaled by s:
//   screenX = viewportWidth - stageY * s   →   stageY = -screenX / s
//   screenY = stageX * s                   →   stageX =  screenY / s
// so a horizontal drag moves content vertically, and vice versa.

const MIN_SCALE = 1
const MAX_SCALE = 30
const DOUBLE_TAP_MS = 300
const DOUBLE_TAP_SLOP = 20
const DOUBLE_TAP_ZOOM = 1.7

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const spread = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)

export function useRotatedMapGestures({ enabled, stageScale, apiRef, paneRef }) {
  useEffect(() => {
    if (!enabled) return
    const pane = paneRef.current
    const el = pane?.querySelector('.react-transform-wrapper')
    if (!el) return

    let gesture = null
    let lastTap = 0

    // { scale, positionX, positionY }. instance.state is the live object; the
    // ref's own `state` is the snapshot fallback.
    const readTransform = () => apiRef.current?.instance?.state || apiRef.current?.state

    // limitToBounds is on, but we drive the transform directly, so keep the
    // content covering the pane ourselves.
    const commit = (px, py, scale) => {
      const w = el.offsetWidth
      const h = el.offsetHeight
      apiRef.current?.setTransform(
        clamp(px, w - w * scale, 0),
        clamp(py, h - h * scale, 0),
        scale,
        0,
      )
    }

    const zoomAboutCentre = (from, to) => {
      const k = to.scale / from.scale
      const cx = el.offsetWidth / 2
      const cy = el.offsetHeight / 2
      commit(cx - (cx - from.px) * k, cy - (cy - from.py) * k, to.scale)
    }

    const onStart = (e) => {
      const state = readTransform()
      if (!state) return
      const base = { px: state.positionX, py: state.positionY, scale: state.scale }
      if (e.touches.length === 1) {
        const t = e.touches[0]
        gesture = { mode: 'pan', x: t.clientX, y: t.clientY, moved: 0, ...base }
      } else if (e.touches.length === 2) {
        gesture = { mode: 'pinch', spread: spread(e.touches[0], e.touches[1]), ...base }
      }
    }

    const onMove = (e) => {
      if (!gesture) return
      if (gesture.mode === 'pan' && e.touches.length === 1) {
        e.preventDefault()
        const dx = e.touches[0].clientX - gesture.x
        const dy = e.touches[0].clientY - gesture.y
        gesture.moved = Math.max(gesture.moved, Math.hypot(dx, dy))
        commit(gesture.px + dy / stageScale, gesture.py - dx / stageScale, gesture.scale)
      } else if (gesture.mode === 'pinch' && e.touches.length === 2) {
        e.preventDefault()
        // Distance between fingers is unaffected by rotation, so the ratio is
        // usable as-is. Anchoring on the pane's centre keeps this simple; the
        // pinch midpoint would need a full screen→content inverse.
        const ratio = spread(e.touches[0], e.touches[1]) / gesture.spread
        zoomAboutCentre(gesture, { scale: clamp(gesture.scale * ratio, MIN_SCALE, MAX_SCALE) })
      }
    }

    const onEnd = (e) => {
      if (e.touches.length) return
      const wasTap = gesture?.mode === 'pan' && gesture.moved < DOUBLE_TAP_SLOP
      const now = e.timeStamp
      if (wasTap && now - lastTap < DOUBLE_TAP_MS) {
        const state = readTransform()
        if (state) {
          zoomAboutCentre(
            { px: state.positionX, py: state.positionY, scale: state.scale },
            { scale: clamp(state.scale * DOUBLE_TAP_ZOOM, MIN_SCALE, MAX_SCALE) },
          )
        }
        lastTap = 0
      } else if (wasTap) {
        lastTap = now
      }
      gesture = null
    }

    el.addEventListener('touchstart', onStart, { passive: false })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onEnd)
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
    }
  }, [enabled, stageScale, apiRef, paneRef])
}
