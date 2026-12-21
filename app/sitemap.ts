import type { MetadataRoute } from 'next';
import { site } from '@/lib/product';

export const dynamic = 'force-static';
export default function sitemap(): MetadataRoute.Sitemap {
  return ['','en/','profiles/','en/profiles/','verify/','en/verify/'].map(path=>({url:site+path}));
}
