/** @type {import('tailwindcss').Config} */
export default {
  content: ["./src/**/*.{ts,tsx,html}"],
  theme: {
    extend: {
      colors: {
        navy: { 950: "#070b16", 900: "#0b1220", 800: "#111a2e", 700: "#1a2540", 600: "#26345a" },
        accent: { DEFAULT: "#38bdf8", strong: "#0ea5e9" },
      },
      fontFamily: { sans: ["Inter", "Segoe UI", "system-ui", "sans-serif"] },
    },
  },
  plugins: [],
};
