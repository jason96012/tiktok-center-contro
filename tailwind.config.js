/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './overlay/**/*.html', './src/**/*.{ts,tsx}', './overlay/**/*.{ts,js}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        ink: {
          900: '#0a0b10',
          850: '#0d0f16',
          800: '#12141d',
          750: '#171a25',
          700: '#1e2230',
          600: '#2a3042',
          500: '#3a4257'
        },
        brand: {
          50: '#eef4ff',
          100: '#dbe6ff',
          200: '#b9ceff',
          300: '#8babff',
          400: '#5a80fb',
          500: '#3a5df0',
          600: '#2b45d4',
          700: '#2436a8',
          800: '#1f2d80'
        },
        mint: '#25e0b0',
        coral: '#ff5f7a',
        amber: '#ffb648'
      },
      fontFamily: {
        sans: ['"Microsoft JhengHei UI"', '"Microsoft JhengHei"', '"PingFang TC"', '"Noto Sans TC"', 'system-ui', 'sans-serif']
      },
      boxShadow: {
        panel: '0 10px 30px -12px rgba(0,0,0,0.55)',
        glow: '0 0 0 1px rgba(90,128,251,0.25), 0 12px 40px -18px rgba(58,93,240,0.7)'
      },
      keyframes: {
        drift: {
          '0%,100%': { transform: 'translate3d(0,0,0) scale(1)', opacity: '0.5' },
          '50%': { transform: 'translate3d(2%, -2%, 0) scale(1.08)', opacity: '0.8' }
        },
        fadeUp: {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' }
        },
        pulseRing: {
          '0%': { boxShadow: '0 0 0 0 rgba(37,224,176,0.5)' },
          '100%': { boxShadow: '0 0 0 14px rgba(37,224,176,0)' }
        }
      },
      animation: {
        drift: 'drift 18s ease-in-out infinite',
        fadeUp: 'fadeUp 0.35s ease-out both',
        pulseRing: 'pulseRing 2.2s ease-out infinite'
      }
    }
  },
  plugins: []
};
