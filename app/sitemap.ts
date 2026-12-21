import type { MetadataRoute } from 'next';
import { site } from '@/lib/product';

export const dynamic = 'force-static';
export default function sitemap(): MetadataRoute.Sitemap {
  return [site,site+'en/'].map(url=>({url}));
}
