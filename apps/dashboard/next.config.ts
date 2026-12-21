import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // standalone build = minimal runtime footprint (see ARCHITECTURE.md §5)
  output: "standalone",
  async redirects() {
    return [
      // Legacy locations kept alive after the settings/navigation reshuffle.
      {
        source: "/notification-channels",
        destination: "/settings/channels",
        permanent: true,
      },
      {
        source: "/workspaces/:id",
        destination: "/workspaces",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
