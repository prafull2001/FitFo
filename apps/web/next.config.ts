import path from "path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1"],
  // This app lives in a pnpm monorepo; pin Turbopack's root to the repo root so
  // the hoisted `next` package (in the root .pnpm store) is inside the root and
  // resolvable in dev.
  turbopack: { root: path.join(__dirname, "..", "..") },
  async rewrites() {
    return [
      // Nirv's coaching application page is a self-contained static file in
      // public/nirv/. This rewrite serves it at /nirv, shadowing the [handle]
      // storefront route (no coach handle "nirv" exists).
      {
        source: "/nirv",
        destination: "/nirv/index.html",
      },
      // Jesse Wilson's coaching application page, same pattern as /nirv. The
      // live /jesse storefront ([handle] route) is untouched.
      {
        source: "/jessewilson",
        destination: "/jessewilson/index.html",
      },
    ];
  },
  async redirects() {
    return [
      // The 2:1 presale page moved to a Jacob-and-Nuno URL. Keep the old link alive.
      {
        source: "/coaching/2-on-1",
        destination: "/coaching/jacob-and-nuno",
        permanent: true,
      },
      // The coach application form moved to /coaching/applications. This lives
      // here rather than in a page calling permanentRedirect() so the old,
      // indexed URL answers with a real HTTP 308 — a statically prerendered
      // redirect page only manages a 200 plus a <meta http-equiv="refresh">.
      {
        source: "/coaching/apply",
        destination: "/coaching/applications",
        permanent: true,
      },
      {
        source: "/live/jacob-nuno",
        destination: "/live/jacob-and-nuno",
        permanent: false,
      },
      {
        source: "/jacob",
        destination: "/jacoboestreichercoaching",
        permanent: true,
      },
      {
        source: "/nuno",
        destination: "/nunoliftz",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
