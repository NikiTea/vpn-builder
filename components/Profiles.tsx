import type {Metadata} from 'next';
import Image from 'next/image';
import {ArrowLeft,ArrowUpRight,Globe2} from 'lucide-react';
import {path,site,repo,type Lang} from '@/lib/product';
import {article,files,tree,source} from '@/lib/profiles';
import {Downloads} from './Downloads';
import './profiles.css';

export function profileMetadata(lang:Lang):Metadata{
  const {title,description}=article[lang];
  const ru=site+'profiles/',en=site+'en/profiles/';
  const url=lang==='ru'?ru:en;
  const image=site+'profiles.png';
  return {
    title:title+' · VPN Builder 1.2.1',description,
    alternates:{canonical:url,languages:{ru,en,'x-default':ru}},
    openGraph:{title,description,url,type:'article',images:[{url:image,width:1470,height:885}]},
    twitter:{card:'summary_large_image',title,description,images:[image]},
  };
}
export function Profiles({lang}:{lang:Lang}){
  const ru=lang==='ru';
  const t=article[lang];
  const home=ru?path:path+'en/';
  return <div className="shell">
    <header className="top">
      <a href={home} className="brand"><Image src={path+'shield.svg'} width={30} height={34} alt=""/>VPN Builder</a>
      <nav aria-label={ru?'Навигация':'Navigation'}>
        <a className="lang" href={path+(ru?'en/':'')+'profiles/'} lang={ru?'en':'ru'}><Globe2 size={17}/>{ru?'EN':'RU'}</a>
        <a href={repo} className="git">GitHub<ArrowUpRight size={15}/></a>
      </nav>
    </header>
    <main className="read">
      <article>
        <a className="inline-link" href={home}><ArrowLeft size={17}/>{t.home}</a>
        <h1>{t.title}</h1>
        <p className="lead">{t.intro}</p>
        <figure>
          <Image priority src={path+'profiles.png'} width={1470} height={885} alt={t.caption}/>
          <figcaption>{t.caption}</figcaption>
        </figure>
        <h2>{t.headings[0]}</h2>
        <ol>{t.steps.map(s=><li key={s}>{s}</li>)}</ol>
        <h2>{t.headings[1]}</h2>
        {t.notes.slice(0,3).map(s=><p key={s}>{s}</p>)}
        <h2>{t.headings[2]}</h2>
        <p>{t.notes[3]}</p>
        <pre><code>{tree}</code></pre>
        <p>{t.notes[4]}</p>
        <h2>{t.headings[3]}</h2>
        <p>{t.notes[5]}</p>
        <div className="actions"><Downloads lang={lang}/></div>
      </article>
      <aside><h2>{t.read}</h2>
        {files.map((f,i)=><a key={f} className="inline-link" href={source+f}>{t.files[i]}<ArrowUpRight size={15}/></a>)}
      </aside>
    </main>
  </div>
}
