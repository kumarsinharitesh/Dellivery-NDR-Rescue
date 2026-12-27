/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          DEFAULT: "#172B3A",
          soft: "#2C4558",
          muted: "#536978",
        },
        ivory: {
          DEFAULT: "#F7F3EA",
          raised: "#FBF8F2",
          sunken: "#EDE7D9",
        },
        jade: {
          DEFAULT: "#2D766B",
          soft: "#E4F0EE",
          dark: "#235C54",
        },
        marigold: {
          DEFAULT: "#E8B45B",
          soft: "#FAF0DC",
          dark: "#9A6B19",
        },
        terracotta: {
          DEFAULT: "#CF684D",
          soft: "#F9EAE5",
          dark: "#A3452D",
        },
        border: {
          warm: "#DDD5C4",
          strong: "#C7BCA6",
        },
      },
      fontFamily: {
        sans: [
          "'DM Sans'",
          "'Noto Sans Devanagari'",
          "'Noto Sans Tamil'",
          "system-ui",
          "-apple-system",
          "sans-serif",
        ],
        mono: ["'JetBrains Mono'", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      borderRadius: {
        card: "12px",
        control: "8px",
      },
    },
  },
  plugins: [],
};
