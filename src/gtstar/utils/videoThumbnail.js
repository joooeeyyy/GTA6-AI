// Poster frames for uploaded clips.
//
// The clips API has always had a `thumbnailUrl` field and the backend has
// always accepted one on upload (GTA6VideoController's upload-and-share takes
// it as a request param) — nothing ever sent it. So every uploaded clip had
// thumbnailUrl: null, which meant the board showed a bare icon and, worse, a
// link shared to Facebook fell back to the site's generic poster. A shared
// clip looked like an advert for the site rather than a clip.
//
// Nothing server-side can fix that cheaply: pulling a frame out of an MP4
// needs a decoder, and there is no keyless service that will do it. The
// browser, however, already has a decoder — it is about to play the file the
// person just chose. So the frame is grabbed here, at upload time, from the
// local File, and uploaded alongside the clip.
//
// Two details that decide whether this is useful or not:
//
//   - The first frame of gameplay footage is very often black: a fade-in, a
//     loading screen, a recorder's lead-in. Seeking to 0 is exactly how you
//     get the black card the site was showing. So several timestamps are
//     tried and the brightest frame wins.
//   - A canvas drawn from a cross-origin video is tainted and toBlob throws.
//     This only ever reads a local File through an object URL, which is
//     same-origin, so it is safe — but it is the reason this cannot be
//     pointed at a remote clip URL later without hitting CORS.

/** Widest poster we keep. Facebook downscales anything larger anyway. */
const MAX_WIDTH = 1280

/** Cheap JPEG, because this is a thumbnail and it sits in the upload path. */
const JPEG_QUALITY = 0.82

/** Give up rather than hold up a post. */
const TIMEOUT_MS = 12000

/**
 * Where in the clip to look, as a fraction of its duration.
 *
 * Not 0: see the note above about black first frames. Several samples, so a
 * fade-in or a title card does not decide the thumbnail on its own.
 */
const SAMPLE_POINTS = [0.1, 0.25, 0.5, 0.02]

/** Mean luma under which we treat a frame as "basically black" and move on. */
const DARK_LUMA = 26

/**
 * Average brightness of a frame, 0–255.
 *
 * Sampled on a small scratch canvas rather than the full frame: reading a
 * megapixel of image data to compute one number would be the slowest part of
 * the whole upload.
 */
function meanLuma(canvas) {
  const scratch = document.createElement('canvas')
  scratch.width = 32
  scratch.height = 18
  const context = scratch.getContext('2d')
  if (!context) return 255
  context.drawImage(canvas, 0, 0, scratch.width, scratch.height)
  const { data } = context.getImageData(0, 0, scratch.width, scratch.height)
  let total = 0
  for (let i = 0; i < data.length; i += 4) {
    // Rec. 601 luma. Eyeballing the green channel would do, but this is cheap.
    total += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
  }
  return total / (data.length / 4)
}

/** Seeks and resolves once a frame is actually available to draw. */
function seekTo(video, time) {
  return new Promise((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      resolve()
    }
    video.addEventListener('seeked', done, { once: true })
    // Safari sometimes fires neither on a short clip. Do not hang on it.
    window.setTimeout(done, 1500)
    try {
      video.currentTime = time
    } catch {
      done()
    }
  })
}

/**
 * Pull a poster frame out of a video File.
 *
 * @param {File} file the clip the person chose
 * @returns {Promise<{ blob: Blob, width: number, height: number } | null>}
 *          null whenever anything at all goes wrong — a missing poster must
 *          never stop a clip being posted.
 */
export async function extractPosterFrame(file) {
  if (!file || typeof document === 'undefined') return null

  const objectUrl = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'metadata'
  video.src = objectUrl

  try {
    const ready = await new Promise((resolve) => {
      const ok = () => resolve(true)
      const fail = () => resolve(false)
      video.addEventListener('loadeddata', ok, { once: true })
      video.addEventListener('error', fail, { once: true })
      window.setTimeout(fail, TIMEOUT_MS)
    })
    if (!ready || !video.videoWidth || !video.videoHeight) return null

    const scale = Math.min(1, MAX_WIDTH / video.videoWidth)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(video.videoWidth * scale)
    canvas.height = Math.round(video.videoHeight * scale)
    const context = canvas.getContext('2d')
    if (!context) return null

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0
    let best = null

    for (const point of SAMPLE_POINTS) {
      // A clip with unknown duration gets one attempt at a fixed offset.
      await seekTo(video, duration ? Math.min(duration * point, duration - 0.05) : 1)
      context.drawImage(video, 0, 0, canvas.width, canvas.height)
      const luma = meanLuma(canvas)
      if (!best || luma > best.luma) {
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY))
        if (blob) best = { blob, luma, width: canvas.width, height: canvas.height }
      }
      // Bright enough to be a real frame — stop paying for more seeks.
      if (best && best.luma > DARK_LUMA * 2) break
      if (!duration) break
    }

    if (!best) return null
    return { blob: best.blob, width: best.width, height: best.height }
  } catch {
    /* Codec the browser will not decode, or a canvas it will not read. */
    return null
  } finally {
    URL.revokeObjectURL(objectUrl)
    video.removeAttribute('src')
    video.load()
  }
}
