import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [
      // The 2:1 presale page moved to a Jacob-and-Nuno URL. Keep the old link alive.
      {
        source: "/coaching/2-on-1",
        destination: "/coaching/jacob-and-nuno",
        permanent: true,
      },
      {
        source: "/live/jacob-nuno",
        destination: "/live/jacob-and-nuno",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
