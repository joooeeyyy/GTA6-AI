// A phone held upright is shown the landscape site turned a quarter turn, rather
// than being asked to rotate the device.
//
// The trick is to keep the layout itself landscape-only: we lay the app out in a
// wide "stage" box and then transform that box into the tall viewport. Everything
// inside measures the stage, so no component needs a portrait case.

const DESKTOP_WIDTH = 1024

// Portrait, on a device that can rotate, and too narrow to show the web layout
// upright → build a rotated stage. Everything else renders as-is.
export function computeStage(viewportWidth, viewportHeight, rotatable) {
  const upright = {
    rotated: false,
    width: viewportWidth,
    height: viewportHeight,
    scale: 1,
    style: undefined,
  }
  if (!rotatable || !viewportWidth || viewportHeight <= viewportWidth) return upright
  if (viewportWidth >= DESKTOP_WIDTH) return upright

  // Lay out at desktop width — or the device's long edge if that is already wider
  // — then scale to the screen, so the result matches what the device shows when
  // it is physically rotated.
  const width = Math.max(DESKTOP_WIDTH, viewportHeight)
  const scale = viewportHeight / width
  const height = viewportWidth / scale

  return {
    rotated: true,
    width,
    height,
    // One stage pixel covers this many screen pixels; gesture code needs it to
    // convert finger movement into stage units.
    scale,
    style: {
      position: 'fixed',
      top: 0,
      left: 0,
      width: `${width}px`,
      height: `${height}px`,
      transformOrigin: '0 0',
      // Read right to left: shrink the stage to the screen's long edge, turn it a
      // quarter turn clockwise (which puts it off to the left), then push it back
      // across into view.
      transform: `translateX(${viewportWidth}px) rotate(90deg) scale(${scale})`,
    },
  }
}
