/** @type {import('next').NextConfig} */
// Exportación estática: `npm run build` genera `out/`, que se puede subir a cualquier hosting
// (Vercel, Netlify, GitHub Pages) y que consola.py también sirve en http://127.0.0.1:8765.
const nextConfig = {
  output: "export",
  images: { unoptimized: true },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
