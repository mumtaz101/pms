/** Same theme as the approved HTML mockup (Inter + JetBrains Mono, navy / royal blue). */
module.exports = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './lib/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-inter)', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'JetBrains Mono', 'monospace'],
      },
      colors: {
        pms: { navy: '#0f172a', royal: '#1e3a8a', slate: '#f8fafc', border: '#e2e8f0' },
      },
    },
  },
  plugins: [],
};
