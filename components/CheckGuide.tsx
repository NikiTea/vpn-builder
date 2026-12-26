import type {Metadata} from 'next';
import {ArrowLeft,ArrowUpRight,Play} from 'lucide-react';
import {path,site,tag,version,type Lang} from '@/lib/product';
import {commands,copy} from '@/lib/check-guide';
import {GuideHeader} from './GuideHeader';
import {VerifyFile} from './VerifyFile';
import {Downloads} from './Downloads';
import './check-guide.css';

const demoVersion='1.3.3';
export function checkMeta(lang:Lang):Metadata{
  const {title,description}=copy[lang];
  const ru=site+'verify/',en=site+'en/verify/';
  const url=lang==='ru'?ru:en;
  const image=site+'verify-'+demoVersion+'-'+lang+'.jpg';
  return {
    title:title+' · VPN Builder '+version,description,
    alternates:{canonical:url,languages:{ru,en,'x-default':ru}},
    openGraph:{title,description,url,type:'video.other',
      videos:[{url:site+'verify-'+demoVersion+'-'+lang+'.mp4',type:'video/mp4',width:1080,height:1920}],
      images:[{url:image,width:720,height:1280}]},
    twitter:{card:'summary',title,description,images:[image]},
  };
}
export function CheckGuide({lang}:{lang:Lang}){
  const home=lang==='ru'?path:path+'en/';
  const text=copy[lang];
  const movie=path+'verify-'+demoVersion+'-'+lang;
  const videoData={
    '@context':'https://schema.org','@type':'VideoObject',inLanguage:lang,
    name:text.movie+' · VPN Builder',description:text.demo,duration:'PT24S',
    uploadDate:'2026-12-26',thumbnailUrl:site+'verify-'+demoVersion+'-'+lang+'.jpg',contentUrl:site+'verify-'+demoVersion+'-'+lang+'.mp4',
  };
  return <div className="shell">
    <GuideHeader lang={lang} topic="verify"/>
    <main className="checking">
      <section className="check-intro" aria-labelledby="check-title">
        <a className="inline-link" href={home}><ArrowLeft size={17}/>{text.home}</a>
        <h1 id="check-title">{text.title}</h1>
        <p>{text.intro}</p>
        <noscript><style>{'.check-intro > .verify{display:none}'}</style><p>{text.nojs}</p></noscript>
        <VerifyFile lang={lang} expanded/>
        <a className="inline-link" href={tag}>{text.link} · {version}<ArrowUpRight size={17}/></a>
        <p className="notice">{text.caution}</p>
      </section>
      <figure className="check-movie">
        <script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify(videoData)}}/>
        <video playsInline controls preload="none" poster={movie+'.jpg'} width={1080} height={1920}
          aria-label={text.movie+' · '+text.length} aria-describedby="movie-text" src={movie+'.mp4'}>
          <track kind="captions" src={movie+'.vtt'} srcLang={lang} label={lang==='ru'?'Русский':'English'}/>
        </video>
        <figcaption><a className="inline-link" href={movie+'.mp4'}><Play size={15}/>{text.length} · {demoVersion}</a></figcaption>
        <details><summary>{text.transcript}</summary><p id="movie-text">{text.demo}</p></details>
      </figure>
      <section className="terminal" aria-labelledby="manual-title">
        <h2 id="manual-title">{text.manual}</h2>
        <p>{text.steps}</p>
        <dl>{commands.map(([os,command])=><div key={os}>
          <dt>{os}</dt>
          <dd><code>{command}</code></dd>
        </div>)}</dl>
        <p>{text.mismatch}</p>
        <div className="actions"><Downloads lang={lang}/></div>
      </section>
    </main>
  </div>
}
