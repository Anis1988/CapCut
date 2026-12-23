/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        studio: {
          bg: '#0b0d10',
          panel: '#12151b',
          elevated: '#191d26',
          border: '#242a36',
          accent: '#00d2d3',
          accentHover: '#1de5e6',
        },
      },
    },
  },
  plugins: [],
};
