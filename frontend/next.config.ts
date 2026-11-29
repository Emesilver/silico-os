import type { NextConfig } from "next";
import { getPublicApiBaseUrl } from "./src/lib/config";

getPublicApiBaseUrl();

const nextConfig: NextConfig = {
  /* config options here */
};

export default nextConfig;
