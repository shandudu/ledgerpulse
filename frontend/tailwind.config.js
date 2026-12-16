/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'PingFang SC', 'Microsoft YaHei', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        obsidian: {
          950: '#0B0F19',
          900: '#131926',
          800: '#1B2335',
          700: '#242E42',
        },
        amberbrand: {
          500: '#F59E0B',
          400: '#FBBF24',
          600: '#D97706',
        },
      },
    },
  },
  plugins: [],
};
