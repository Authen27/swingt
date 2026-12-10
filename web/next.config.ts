import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Keep a visited page for 30 s in the browser's router cache, so moving back and forth between pages doesn't
    // re-render on the server each time (interaction audit I4, plan step 17.1). Data changes daily, live prices
    // arrive over Realtime, and every write calls router.refresh() or revalidatePath, which clears this cache.
    staleTimes: { dynamic: 30 },
  },
};

export default nextConfig;
