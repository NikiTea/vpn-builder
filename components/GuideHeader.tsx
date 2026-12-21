import Image from 'next/image';
import {ArrowUpRight,Globe2} from 'lucide-react';
import {path,repo,type Lang} from '@/lib/product';

export function GuideHeader({lang,topic}:{lang:Lang;topic:'profiles'|'verify'}){
  const ru=lang==='ru';
  return <header className="top">
    <a href={ru?path:path+'en/'} className="brand"><Image src={path+'shield.svg'} width={30} height={34} alt=""/>VPN Builder</a>
    <nav aria-label={ru?'Навигация':'Navigation'}>
      <a className="lang" href={path+(ru?'en/':'')+topic+'/'} lang={ru?'en':'ru'} aria-label={ru?'EN · English':'RU · Русский'}>
        <Globe2 size={17}/>{ru?'EN':'RU'}
      </a>
      <a href={repo} className="git">GitHub<ArrowUpRight size={15}/></a>
    </nav>
  </header>
}
