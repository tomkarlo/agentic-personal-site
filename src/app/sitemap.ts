import type { MetadataRoute } from "next";
import { LAST_UPDATED, SITE_URL } from "@/content/profile";

export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: SITE_URL, lastModified: LAST_UPDATED }, { url: `${SITE_URL}/privacy` }];
}
