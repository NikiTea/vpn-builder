import { Document, pageMeta } from '@/components/Document';
export const metadata = pageMeta('en');
export default function Layout({children}:{children:React.ReactNode}) {
  return <Document lang="en">{children}</Document>;
}
