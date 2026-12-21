import type { MetadataRoute } from 'next';
import { site } from '@/lib/product';

export const dynamic = 'force-static';
export default function sitemap(): MetadataRoute.Sitemap {
  return [site,site+'en/',site+'profiles/',site+'en/profiles/'].map(url=>({url}));
}
