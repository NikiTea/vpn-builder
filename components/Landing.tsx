import Image from 'next/image';
import {ArrowUpRight, ChevronDown, Globe2, GitBranch, CodeXml} from 'lucide-react';
import {repo,guide,path,version,tag,type Lang} from '@/lib/product';
import {content} from '@/lib/text';
import {Preview} from './Preview';
import {Downloads} from './Downloads';

export function Landing({lang}:{lang:Lang}){
  const t=content[lang];
  const ru=lang==='ru';
  return <div className="shell">
    <a className="skip" href="#main">{t.skip}</a>
    <header className="top">
      <a href={ru?path:path+'en/'} className="brand"><Image src={path+'shield.svg'} width={30} height={34} alt=""/>VPN Builder</a>
      <nav aria-label={ru?'Навигация':'Navigation'}>
        <a href="#setup" className="nav-wide">{t.steps}</a>
        <a href="#faq" className="nav-wide">FAQ</a>
        <a className="lang" href={ru?path+'en/':path} lang={ru?'en':'ru'} aria-label={ru?'EN · English':'RU · Русский'}><Globe2 size={17}/>{ru?'EN':'RU'}</a>
        <a href={repo} className="git"><GitBranch size={16}/>GitHub<ArrowUpRight size={15}/></a>
      </nav>
    </header>
    <main id="main">
      <div className="intro">
        <a href={tag} className="version"><span/> VPN Builder {version} <ArrowUpRight size={15}/></a>
        <h1>{t.hero[0]}<br/><span>{t.hero[1]}</span></h1>
        <p className="pitch">{t.pitch}</p>
        <p className="terms">{ru?<>Нужны аккаунты Cloudflare и Gcore. <a href="https://www.cloudflare.com/terms/">Условия Cloudflare, п. 2.2.1(j)</a> запрещают предоставлять VPN и прокси без письменного разрешения. Бесплатное использование зависит от тарифов и квот обоих провайдеров.</>:<>Cloudflare and Gcore accounts required. <a href="https://www.cloudflare.com/terms/">Cloudflare’s terms, §2.2.1(j)</a> prohibit providing VPN or proxy services without written permission. Free use depends on both providers’ plans and quotas.</>}</p>
        <div className="actions">
          <Downloads lang={lang}/>
          <a href={repo} className="source"><CodeXml size={19}/>{t.source}</a>
        </div>
        <div className="platforms">Windows 10/11 <i/> macOS <i/> Linux</div>
      </div>
      <Preview lang={lang}/>
      <section id="faq" aria-labelledby="questions">
        <div><h2 id="questions">{t.faq}</h2>
          <a className="inline-link" href={tag}>{ru?'Что нового в '+version:'New in '+version}<ArrowUpRight size={17}/></a>
          <a className="inline-link" href={repo+'/discussions/1'}>{ru?'Рассказать о первом запуске':'Share first-launch feedback'}<ArrowUpRight size={17}/></a>
          <a className="inline-link" href={path+(ru?'':'en/')+'verify/'}>{ru?'Проверить файл по SHA-256':'Verify a file with SHA-256'}<ArrowUpRight size={17}/></a>
          <a className="inline-link" href={path+(ru?'':'en/')+'profiles/'}>{ru?'Как сменить профиль':'Switching profiles'}<ArrowUpRight size={17}/></a>
          <a className="inline-link" href="https://gcore.com/pricing/edge-network">{ru?'Тарифы Gcore':'Gcore pricing'}<ArrowUpRight size={17}/></a>
          <a className="inline-link" href={guide}>{t.manual}<ArrowUpRight size={17}/></a>
        </div>
        <div>{t.answers.map(([q,a])=><details key={q}>
          <summary>{q}<ChevronDown size={20}/></summary><p>{a}</p>
        </details>)}</div>
      </section>
    </main>
    <footer>
      <span>VPN Builder · <a href="https://github.com/NikiTea">NikiTea</a> · <a href={repo+'/blob/main/LICENSE'}>MIT</a> · <a href={path+'notices.txt'}>{ru?'Лицензии':'Licenses'}</a></span>
      <a href={repo+'/blob/main/SECURITY.md'}>{t.safety}<ArrowUpRight size={15}/></a>
      <p>{t.disclaimer}</p>
    </footer>
  </div>
}
