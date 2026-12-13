import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        obsidian: {
          950: "#05070B",
          900: "#0A0E17",
          850: "#0F1523",
          800: "#151D2F",
          700: "#1E293B",
        },
        brand: {
          cyan: "#22D3EE",
          indigo: "#6366F1",
          amber: "#F59E0B",
        },
      },
    },
  },
  plugins: [],
};

export default config;

