import type { Metadata } from 'next';
import { site, path, version, repo, latest, type Lang } from '@/lib/product';
import { content } from '@/lib/text';
import '@fontsource-variable/manrope';
import '@/app/style.css';

export function pageMeta(lang:Lang):Metadata{
  const {title,description}=content[lang];
  const url=lang==='ru'?site:site+'en/';
  const image = site+'share-'+lang+'.png';
  return {
    title,description,
    icons:{icon:path+'shield.svg'},
    alternates:{canonical:url,languages:{'ru':site,'en':site+'en/','x-default':site}},
    openGraph:{title,description,url,type:'website',siteName:'VPN Builder',locale:lang==='ru'?'ru_RU':'en_US',images:[{url:image,width:1200,height:630,alt:title}]},
    twitter:{card:'summary_large_image',title,description,images:[image]},
  };
}
export function Document({lang,children}:{lang:Lang;children:React.ReactNode}) {
  const product={
    '@context':'https://schema.org','@type':'SoftwareApplication',
    name:'VPN Builder',applicationCategory:'UtilitiesApplication',
    operatingSystem:'Windows, macOS, Linux',softwareVersion:version,
    description:content[lang].description,inLanguage:['ru','en'],
    url:lang==='ru'?site:site+'en/',downloadUrl:latest,license:repo+'/blob/main/LICENSE',
    screenshot:site+'step-4.png',isAccessibleForFree:true,
    author:{'@type':'Person',name:'NikiTea',url:'https://github.com/NikiTea'},
  };
  return <html lang={lang}>
    <body>
      <script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify(product)}}/>
      {children}
    </body>
  </html>
}
