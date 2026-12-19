/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'], mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'] },
      colors: { ink: { 950: '#07090d', 900: '#0c1017', 850: '#111620', 800: '#171d29', 700: '#232b3a', 600: '#33405a', 400: '#8a96ad', 200: '#cfd6e4' } },
    },
  },
  plugins: [],
};
