import type { Config } from "tailwindcss";

/**
 * Design system: dark #101312 canvas, lime accent (#BAF91A / #E2FF99), purple highlight
 * (#876DFF). The Tailwind `zinc`, `indigo` and `emerald` scales are re-mapped so every
 * existing utility class picks up the new palette: zinc -> green-tinted neutrals,
 * indigo -> lime (primary accent), emerald -> lime-green (success).
 */
const config: Config = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          "Hanken Grotesk",
          "Neue Montreal",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "sans-serif",
        ],
        mono: [
          "JetBrains Mono",
          "ui-monospace",
          "SFMono-Regular",
          "Menlo",
          "Monaco",
          "Consolas",
          "monospace",
        ],
      },
      colors: {
        canvas: "#101312",
        surface: "#151a17",
        panel: "#1a211d",
        border: "#2a332d",
        ink: "#101312",
        accent: { DEFAULT: "#BAF91A", soft: "#E2FF99" },
        highlight: "#876DFF",
        zinc: {
          50: "#f7f9f5",
          100: "#f0f3ec",
          200: "#e0e5da",
          300: "#c3cabd",
          400: "#98a093",
          500: "#737b6f",
          600: "#565d53",
          700: "#3b423a",
          800: "#272d27",
          900: "#191e1a",
          950: "#101312",
        },
        indigo: {
          50: "#f8ffe0",
          100: "#f1ffc2",
          200: "#E2FF99",
          300: "#d4fb68",
          400: "#c8fa3d",
          500: "#BAF91A",
          600: "#BAF91A",
          700: "#93c912",
          800: "#668a0d",
          900: "#34470a",
        },
        emerald: {
          100: "#eaffbd",
          200: "#d9ff85",
          300: "#c5fb4f",
          400: "#a8ee2b",
          500: "#8fd41a",
          600: "#6fa610",
          900: "#2b3d0a",
          950: "#1b2806",
        },
      },
      borderRadius: {
        md: "0.65rem",
        lg: "1rem",
        xl: "1.25rem",
      },
      boxShadow: {
        glass: "0 1px 0 0 rgba(255,255,255,0.05) inset, 0 18px 40px -22px rgba(0,0,0,0.8)",
        glow: "0 0 0 1px rgba(186,249,26,0.35), 0 8px 28px -8px rgba(186,249,26,0.45)",
      },
      keyframes: {
        "fade-up": {
          "0%": { opacity: "0", transform: "translateY(10px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "fade-in": { "0%": { opacity: "0" }, "100%": { opacity: "1" } },
        "pop-in": {
          "0%": { opacity: "0", transform: "scale(0.97) translateY(6px)" },
          "100%": { opacity: "1", transform: "scale(1) translateY(0)" },
        },
        shimmer: {
          "0%": { backgroundPosition: "-200% 0" },
          "100%": { backgroundPosition: "200% 0" },
        },
        "glow-pulse": {
          "0%, 100%": { opacity: "0.55" },
          "50%": { opacity: "1" },
        },
      },
      animation: {
        "fade-up": "fade-up 0.5s cubic-bezier(0.22, 1, 0.36, 1) both",
        "fade-in": "fade-in 0.4s ease-out both",
        "pop-in": "pop-in 0.28s cubic-bezier(0.22, 1, 0.36, 1) both",
        shimmer: "shimmer 2.2s linear infinite",
        "glow-pulse": "glow-pulse 2.4s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};

export default config;
