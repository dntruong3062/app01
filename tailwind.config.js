/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Segoe UI Variable"', '"Segoe UI"', 'Inter', 'system-ui', '-apple-system', '"Helvetica Neue"', 'Arial', 'sans-serif'],
        mono: ['"Cascadia Code"', 'Consolas', '"SF Mono"', 'Menlo', 'monospace'],
      },
      colors: {
        ink: {
          950: '#07090f',
          900: '#0b0f17',
          850: '#0f1420',
          800: '#131a28',
          700: '#1b2436',
          600: '#263149',
          500: '#3a4766',
        },
      },
      keyframes: {
        'alert-pulse': {
          '0%, 100%': { boxShadow: '0 0 0 0 rgba(244, 63, 94, 0.55)' },
          '50%': { boxShadow: '0 0 0 8px rgba(244, 63, 94, 0)' },
        },
        'fade-in': {
          from: { opacity: '0', transform: 'translateY(4px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'alert-pulse': 'alert-pulse 1.4s ease-in-out infinite',
        'fade-in': 'fade-in 180ms ease-out',
      },
    },
  },
  plugins: [],
};
