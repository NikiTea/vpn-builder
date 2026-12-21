'use client';
import {useEffect,useRef,useState} from 'react';
import {ChevronDown,FileCheck2,FolderOpen,Square,TriangleAlert} from 'lucide-react';
import {version,type Lang} from '@/lib/product';
import {verifyDownload} from '@/lib/verify';

const words={
  ru:{
    title:'Проверить скачанный файл',pick:'Выбрать файл',cancel:'Остановить',
    intro:`Выберите один из файлов VPN Builder ${version}. Проверка SHA-256 идёт в браузере. Файл остаётся на устройстве.`,
    running:'Сверяем SHA-256',match:'SHA-256 совпадает с файлом релиза',
    limit:'Совпадение подтверждает целостность файла. Оно не заменяет цифровую подпись.',
    size:`Размер не совпадает ни с одной сборкой ${version}. Проверьте версию и дождитесь завершения загрузки.`,
    mismatch:'SHA-256 не совпадает. Не запускайте файл. Скачайте сборку заново из GitHub Releases.',
    error:'Не удалось прочитать файл. Выберите его ещё раз или сравните SHA-256 вручную.',
    stopped:'Проверка остановлена. Можно выбрать файл заново.',
  },
  en:{
    title:'Verify a downloaded file',pick:'Choose a file',cancel:'Cancel',
    intro:`Select a VPN Builder ${version} package. Your browser checks SHA-256 on this device. The file stays local.`,
    running:'Checking SHA-256',match:'SHA-256 matches this release file',
    limit:'A match confirms file integrity. It does not replace a digital signature.',
    size:`The size differs from all ${version} packages. Check the version and wait for the download to finish.`,
    mismatch:'SHA-256 mismatch. Do not run this file. Download a fresh copy from GitHub Releases.',
    error:'Could not read the file. Choose it again or compare the SHA-256 values manually.',
    stopped:'Check cancelled. You can select a file again.',
  },
};

type Result = Awaited<ReturnType<typeof verifyDownload>> | {kind:'idle'|'running'|'error'|'stopped'};

export function VerifyFile({lang,expanded=false}:{lang:Lang;expanded?:boolean}){
  const t=words[lang];
  const input=useRef<HTMLInputElement>(null);
  const current=useRef<AbortController|null>(null);
  const [percent,setPercent]=useState(0);
  const [result,setResult]=useState<Result>({kind:'idle'});
  const busy=result.kind==='running';
  function stop(kind:'idle'|'stopped'){
    current.current?.abort();
    current.current=null;
    setResult({kind});
  }
  useEffect(()=>{
    const dialog=input.current?.closest('dialog');
    const close=()=>stop('idle');
    dialog?.addEventListener('close',close);
    return ()=>{current.current?.abort(); dialog?.removeEventListener('close',close)};
  },[]);
  async function check(file:File){
    current.current?.abort();
    const run=new AbortController();
    current.current=run;
    setPercent(0);
    setResult({kind:'running'});
    try{
      const verdict=await verifyDownload(file,run.signal,setPercent);
      if(!run.signal.aborted) setResult(verdict);
    }catch{
      if(!run.signal.aborted) setResult({kind:'error'});
    }finally{
      if(current.current===run)current.current=null;
    }
  }
  return <details className="verify" open={expanded||undefined} onToggle={e=>{if(!e.currentTarget.open)stop('idle')}}>
    <summary><FileCheck2 size={18}/>{t.title}<ChevronDown size={18}/></summary>
    <p>{t.intro}</p>
    <input hidden ref={input} type="file" aria-label={t.pick} onChange={event=>{
      const file=event.target.files?.[0];
      event.target.value='';
      if(file)void check(file);
    }}/>
    <button type="button" onClick={()=>busy?stop('stopped'):input.current?.click()}>
      {busy?<Square size={16}/>:<FolderOpen size={18}/>}{busy?t.cancel:t.pick}
    </button>
    <div role="status" aria-atomic="true" className={'verdict '+result.kind}>
      {result.kind==='match'?<>
        <strong><FileCheck2 size={18}/>{t.match}</strong>
        <code>{result.name}</code><p>{t.limit}</p>
      </>:result.kind==='idle'?null:busy?<p>{t.running}</p>:<p>
        {result.kind!=='stopped'&&<TriangleAlert size={18}/>}{t[result.kind]}
      </p>}
    </div>
    {busy&&<progress value={percent} max={100} aria-label={t.running}/>}
  </details>
}
