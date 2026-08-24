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
      },
      animation: {
        'peek-in': 'peek-in 220ms ease-out both',
      },
    },
  },
  plugins: [],
}
