/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      // Entrance for the chat preview that appears beside the map's chat icon
      // (components/ChatPeek.jsx) — it slides out from under the icon it hangs off.
      keyframes: {
        'peek-in': {
          '0%': { opacity: '0', transform: 'translateX(0.75rem) scale(0.96)' },
          '100%': { opacity: '1', transform: 'translateX(0) scale(1)' },
        },
        // Entrance for the creator-rewards popup (components/ClipsRewardPopup.jsx):
        // it lands from slightly below with a small overshoot so it reads as a
        // card dropping onto the feed rather than a page element fading in.
        'pop-in': {
          '0%': { opacity: '0', transform: 'translateY(1.25rem) scale(0.94)' },
          '70%': { opacity: '1', transform: 'translateY(-0.15rem) scale(1.01)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        // The soft colour wash behind that popup, drifting so the card never
        // looks like a flat screenshot.
        'aurora': {
          '0%, 100%': { transform: 'translate3d(-8%, -6%, 0) scale(1.1)' },
          '50%': { transform: 'translate3d(8%, 6%, 0) scale(1.25)' },
        },
        // One-off diagonal sheen across the popup's headline row.
        'sheen': {
          '0%': { transform: 'translateX(-120%) skewX(-18deg)' },
          '100%': { transform: 'translateX(220%) skewX(-18deg)' },
        },
      },
      animation: {
        'peek-in': 'peek-in 220ms ease-out both',
        'pop-in': 'pop-in 360ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'aurora': 'aurora 14s ease-in-out infinite',
        'sheen': 'sheen 2.6s ease-in-out 0.5s infinite',
      },
    },
  },
  plugins: [],
}
