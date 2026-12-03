import type { MetadataRoute } from "next";
import { SITE_URL } from "@/content/profile";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/api/chat" },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
