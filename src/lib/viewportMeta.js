// Landscape on a phone should look like the web view, not a shrunken variant of
// it. Rather than special-casing sizes for small screens, we tell the browser the
// viewport is a desktop 1024px wide while the device is held sideways: every
// `lg:` style, the 420px clips rail and the full-size controls all apply, and the
// browser scales the finished layout down to fit the screen.
//
// Portrait keeps the true device width so the "rotate your device" gate renders
// at normal reading size.

const DESKTOP_WIDTH = 1024

const DEVICE_VIEWPORT =
  'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover'

// No initial-scale here on purpose: the browser then picks the scale that fits
// 1024px onto the screen, which is exactly the zoom-to-fit we want.
const DESKTOP_VIEWPORT = `width=${DESKTOP_WIDTH}, user-scalable=no, viewport-fit=cover`

// Coarse pointer with no hover ≈ a device that can physically rotate. Desktop
// browsers keep their real viewport however the window is shaped.
function isRotatableDevice() {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia('(hover: none) and (pointer: coarse)').matches
    : false
}

// The device's CSS width when held in landscape, i.e. its longest edge. Read from
// `screen` rather than `innerWidth` because it isn't affected by the viewport tag
// this module rewrites — otherwise the measurement would chase its own changes.
function landscapeWidth() {
  const screen = window.screen || {}
  return Math.max(screen.width || 0, screen.height || 0)
}

function desiredContent() {
  const isLandscape = window.matchMedia('(orientation: landscape)').matches
  // Tablets already wider than a desktop breakpoint need no override; scaling
  // them to 1024 would magnify the layout instead of fitting it.
  const needsOverride = isRotatableDevice() && landscapeWidth() < DESKTOP_WIDTH
  return isLandscape && needsOverride ? DESKTOP_VIEWPORT : DEVICE_VIEWPORT
}

function apply() {
  const content = desiredContent()
  const current = document.querySelector('meta[name="viewport"]')
  if (current && current.getAttribute('content') === content) return
  // Replace the element instead of editing `content` in place: Safari has a long
  // history of ignoring in-place edits to the viewport tag.
  const meta = document.createElement('meta')
  meta.name = 'viewport'
  meta.content = content
  if (current) current.remove()
  document.head.appendChild(meta)
}

// Applies the right viewport immediately and keeps it in step with rotation.
// Returns a cleanup function for symmetry; the app never unmounts in practice.
export function installViewportMode() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  let timer
  const sync = () => {
    apply()
    // iOS reports pre-rotation dimensions while orientationchange dispatches, so
    // re-check once the rotation has settled.
    clearTimeout(timer)
    timer = setTimeout(apply, 300)
  }
  sync()
  window.addEventListener('orientationchange', sync)
  window.addEventListener('resize', sync)
  return () => {
    clearTimeout(timer)
    window.removeEventListener('orientationchange', sync)
    window.removeEventListener('resize', sync)
  }
}
