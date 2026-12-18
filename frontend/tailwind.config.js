/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: ['class', '[data-theme="dark"]'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Segoe UI Variable"', '"Segoe UI"', '"Microsoft YaHei UI"', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"Cascadia Mono"', '"Cascadia Code"', 'Consolas', '"Microsoft YaHei UI"', 'monospace'],
      },
      colors: {
        app: 'var(--bg-app)',
        sidebar: 'var(--bg-sidebar)',
        elevated: 'var(--bg-elevated)',
        surface: 'var(--bg-surface)',
        terminal: 'var(--bg-terminal)',
        accent: 'var(--accent)',
      },
    },
  },
  plugins: [],
}
