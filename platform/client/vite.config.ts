import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * Build for the login screens (Issue #129). The platform server
 * serves the build under /platform/login on the shared domain
 * (DESIGN-INTEGRATION 8-3-1; the path moved from /login with
 * Issue #149 so it cannot collide with the timetable v4's /login).
 * Unlike the schedule screens, whose prefix carries a school slug
 * this build cannot know, the login path is fixed, so asset URLs
 * are absolute under /platform/login/ and the entry page works
 * both at /platform/login and at any path below it.
 * The top page (top.html, Issue #366) is a second entry of the same
 * build: the server answers GET / with it, and because its assets
 * are absolute under /platform/login/ too, they resolve from there.
 * choose.html (Issue #370) is what GET / answers a signed-in person.
 * During development, `vite dev` serves the screens on their own
 * (http://localhost:5174/platform/login/) and proxies the platform
 * API to the platform server.
 */
export default defineConfig({
  plugins: [react()],
  base: "/platform/login/",
  // The icons both clients share (Issue #385), copied to the root
  // of the build as they are.
  publicDir: "../../assets/favicon",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL("index.html", import.meta.url)),
        choose: fileURLToPath(new URL("choose.html", import.meta.url)),
        top: fileURLToPath(new URL("top.html", import.meta.url)),
      },
    },
  },
  server: {
    port: 5174,
    proxy: {
      "/platform": "http://localhost:3001",
    },
  },
});
