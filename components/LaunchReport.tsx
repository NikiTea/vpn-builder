'use client';
import {useState} from 'react';
import {ArrowUpRight, Copy} from 'lucide-react';
import {type Lang, type System, feedback, version} from '@/lib/product';

const sources:Record<string,string> = {
  producthunt:'Product Hunt',techtools:'TechTools',promoteindex:'PromoteIndex',
  nostr:'Nostr',bluesky:'Bluesky',devshelf:'DevShelf',postlaunchkit:'PostLaunchKit',
  findopensources:'FindOpenSources',github:'GitHub',silentstars:'SilentStars',
  freestack:'FreeStack',reddit:'Reddit',mastodon:'Mastodon',libhunt:'LibHunt',
};

export function LaunchReport({lang,os}:{lang:Lang;os:System}){
  const ru=lang==='ru';
  const [origin,setOrigin]=useState('');
  const [status,setStatus]=useState('');
  function prepare(){
    const key=new URLSearchParams(location.search).get('utm_source')?.toLowerCase()??'';
    setOrigin(Object.hasOwn(sources,key)?sources[key]:'');
    setStatus('');
  }
  const sample=[version,os,ru?'[тип файла]':'[package]',ru?'[что появилось на экране]':'[what appeared on screen]',origin].filter(Boolean).join(' · ');
  async function copy(){
    try{await navigator.clipboard.writeText(sample);setStatus(ru?'Скопировано':'Copied')}
    catch{setStatus(ru?'Выделите текст и скопируйте вручную.':'Select the text and copy manually.')}
  }
  return <div className="launch-report">
    <a className="inline-link" href={feedback}>{ru?'Отзыв о запуске на GitHub':'Share launch feedback on GitHub'}<ArrowUpRight size={16}/></a>
    <details onToggle={e=>{if(e.currentTarget.open)prepare()}}>
      <summary>{ru?'Шаблон отзыва':'First-launch report template'}</summary>
      <p>{ru?'Появился экран входа? Этого достаточно. Отзыв на GitHub публичный и добровольный. Удалите лишнее, включая источник, если хотите. Не добавляйте ключи, QR-коды, адреса или логи.':'Reached the sign-in screen? That’s enough. GitHub comments are public and optional. Remove any details you prefer, including the source. Never post keys, QR codes, addresses or logs.'}</p>
      <p className="example">{sample}</p>
      <button onClick={copy} type="button"><Copy size={16}/>{ru?'Скопировать шаблон':'Copy template'}</button>
      <span role="status">{status}</span>
    </details>
  </div>
}
