'use client';
import {useRef,useState} from 'react';
import {Download, X, ArrowUpRight, Copy, Check} from 'lucide-react';
import {motion,useReducedMotion} from 'framer-motion';
import {systems,formats,localOS,getChoices,version,repo,latest,feedback,type Lang,type Format,type System} from '@/lib/product';
import {content} from '@/lib/text';
import {VerifyFile} from './VerifyFile';

function Checksum({sha,lang}:{sha:string;lang:Lang}){
  const [message,setMessage]=useState('');
  const t=content[lang];
  async function copy(){
    try {await navigator.clipboard.writeText(sha);setMessage(t.copied)}
    catch {setMessage(t.copyError)}
  }
  return <details className="checksum">
    <summary>SHA-256</summary>
    <div><code>{sha}</code>
      <button onClick={copy} className="icon-btn" aria-label={t.checksum} title={t.checksum}>
        {message===t.copied?<Check size={18}/>:<Copy size={18}/>}
      </button>
    </div>
    <span role="status">{message}</span>
  </details>;
}
export function Downloads({lang}:{lang:Lang}){
  const dialog=useRef<HTMLDialogElement>(null);
  const reduce=useReducedMotion();
  const [os,setOS]=useState<System>('Windows');
  const [format,setFormat]=useState<Format>('AppImage');
  const t=content[lang];
  const ru=lang==='ru';
  function open(event:React.MouseEvent<HTMLAnchorElement>){
    if (!dialog.current?.showModal || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setOS(localOS());
    dialog.current.showModal();
  }
  return <>
    <motion.a className="download" href={latest} aria-haspopup="dialog" onClick={open} whileTap={reduce?{}:{scale:.98}}>
      <Download size={21}/>{t.download}
    </motion.a>
    <dialog ref={dialog} className="modal downloads" aria-labelledby="dl-label" onClick={event=>{if(event.target===dialog.current)dialog.current?.close()}}>
      <div className="modal-box">
        <header className="flex items-center justify-between gap-2">
          <h2 id="dl-label">{t.choose}</h2>
          <button type="button" className="icon-btn" aria-label={t.close} onClick={()=>dialog.current?.close()}><X size={20}/></button>
        </header>
        <div className="byline">VPN Builder {version} · GitHub Releases</div>
        <div role="group" aria-label={t.system} className="seg">
          {systems.map((s)=><button type="button" key={s} onClick={()=>setOS(s)} aria-pressed={s===os}>{s}</button>)}
        </div>
        {os==='Linux'&&<label className="flex items-center justify-between gap-2 mt-4">{t.format}
          <select value={format} onChange={(e)=>setFormat(e.target.value as Format)}>
            {formats.map(f=><option key={f}>{f}</option>)}
          </select>
        </label>}
        <p className="help" aria-live="polite">{t.osHelp[os]}</p>
        <ul className="builds">
          {getChoices(os,format,ru).map(file=><li key={file.name}>
            <a href={file.url}>
              <span className="sr-only">{t.get}</span>
              <span className="min-w-0"><strong>{file.label}</strong><small>{file.name}</small></span>
              <span className="amount">{Math.round(file.size/1e6)} {ru?'МБ':'MB'}<Download size={18}/></span>
            </a>
            <Checksum sha={file.sha} lang={lang}/>
          </li>)}
        </ul>
        <VerifyFile lang={lang}/>
        <div className="flex flex-wrap justify-between gap-x-3 pt-2">
          <a className="inline-link" href={repo+'/releases'}>{t.all}<ArrowUpRight size={16}/></a>
          <a className="inline-link" href={repo+'/blob/main/SECURITY.md'}>{t.safety}<ArrowUpRight size={16}/></a>
        </div>
        <a className="inline-link" href={feedback}>{ru?'Отзыв о запуске на GitHub':'Share launch feedback on GitHub'}<ArrowUpRight size={16}/></a>
      </div>
    </dialog>
  </>
}
