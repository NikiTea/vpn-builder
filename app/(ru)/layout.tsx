import { Document, pageMeta } from '@/components/Document';
export const metadata = pageMeta('ru');
export default function Layout({children}:{children:React.ReactNode}) {
  return <Document lang="ru">{children}</Document>;
}
