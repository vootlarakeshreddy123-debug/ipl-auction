/** Cream Sand theme: warm neutral surfaces, light sidebar, dark readable typography. */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    borderRadius: { none: '0', sm: '2px', DEFAULT: '3px', md: '4px', lg: '6px', full: '9999px' },
    extend: {
      colors: {
        /* Re-map the existing ink tokens so every existing screen becomes light. */
        ink: {
          950: '#F8F4ED', /* application background */
          900: '#F1E6D8', /* cream sidebar */
          850: '#FFFCF7', /* cards and raised surfaces */
          800: '#F5EBDD', /* hover surfaces */
          700: '#E9D9C5', /* selected navigation/tab */
          600: '#DCC8AF',
          500: '#BBA58A',
        },
        line: { DEFAULT: '#E4D8C8', strong: '#D2C1AC' },
        accent: { DEFAULT: '#8B623A', strong: '#A87849', muted: '#B8956C', ink: '#FFF9F1' },
        /* Existing slate utility names are retained, but tuned for the light theme. */
        slate: {
          50: '#29251F',
          100: '#39342D',
          200: '#4A443B',
          300: '#5B544A',
          400: '#756C60',
          500: '#8A8073',
          600: '#A19688',
          700: '#B6AA9B',
          800: '#D5C9B9',
          900: '#EDE4D8',
        },
        /* Existing text-white utilities are used for dark-theme contrast; make them readable on cream. */
        white: '#29251F',
        live: '#C44747',
        sold: '#27845F',
        warn: '#A96C18',
      },
      fontFamily: {
        display: ['"Barlow Condensed"', '"Arial Narrow"', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
      },
      keyframes: {
        rise: { from: { opacity: '0', transform: 'translateY(6px)' }, to: { opacity: '1', transform: 'none' } },
        fade: { from: { opacity: '0' }, to: { opacity: '1' } },
        beat: { '0%,100%': { opacity: '1' }, '50%': { opacity: '.35' } },
        sweep: { from: { transform: 'translateX(-100%)' }, to: { transform: 'none' } },
      },
      animation: {
        rise: 'rise .22s ease-out both',
        fade: 'fade .18s ease-out both',
        beat: 'beat 1.4s ease-in-out infinite',
        sweep: 'sweep .35s cubic-bezier(.2,.8,.2,1) both',
      },
    },
  },
  plugins: [],
}
