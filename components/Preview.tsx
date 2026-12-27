'use client';
import Image from 'next/image';
import {useRef,useState} from 'react';
import {ArrowLeft, ArrowRight, Maximize2, X} from 'lucide-react';
import {motion,useReducedMotion} from 'framer-motion';
import {path,type Lang} from '@/lib/product';
import {content} from '@/lib/text';

export function Preview({lang}:{lang:Lang}){
  const t=content[lang];
  const [step,setStep]=useState(0);
  const dialog=useRef<HTMLDialogElement>(null);
  const reduce=useReducedMotion();
  function show(index:number){
    setStep((index+t.setup.length)%t.setup.length);
    dialog.current?.showModal();
  }
  return <>
    <div className="visual">
      <button className="preview" aria-label={t.preview} aria-haspopup="dialog" onClick={()=>show(3)}>
        <Image priority src={path+'step-4.png'} width={1710} height={1790} alt={t.dashboard}/>
        <span className="maximize"><Maximize2 size={17}/></span>
      </button>
      <p className="preview-caption">{t.sample}</p>
    </div>
    <section className="tour" id="setup" aria-labelledby="tour-title">
      <h2 id="tour-title">{t.tour}</h2>
      <ol className="steps">
        {t.setup.map(([label,info],i)=><li key={label}>
          <button onClick={()=>show(i)} aria-haspopup="dialog">
            <span className="sr-only">{t.view}</span>
            <span className="step-count">0{i+1}</span>
            <strong>{label}<ArrowRight size={18}/></strong>
            <span className="note">{info}</span>
          </button>
        </li>)}
      </ol>
    </section>
    <dialog ref={dialog} className="modal gallery" aria-labelledby="gallery-label"
      onKeyDown={e=>{if(e.key==='ArrowRight')show(step+1);if(e.key==='ArrowLeft')show(step-1)}}
      onClick={e=>{if(e.target===dialog.current)dialog.current.close()}}>
      <div className="gallery-body">
        <header className="flex items-center justify-between gap-3">
          <h2 id="gallery-label" aria-live="polite">{step+1}/4 · {t.setup[step][0]}</h2>
          <button className="icon-btn" aria-label={t.close} onClick={()=>dialog.current?.close()}><X size={20}/></button>
        </header>
        <motion.div key={step} initial={reduce?false:{opacity:.4}} animate={{opacity:1}} transition={{duration:.18}} className="shot">
          <Image unoptimized loading="eager" src={path+'step-'+(step+1)+'.png'} width={step===3?1710:1380} height={[1355,1080,1536,1790][step]} alt={step===3?t.dashboard:t.setup[step][1]}/>
        </motion.div>
        <div className="controls">
          <button className="icon-btn" aria-label={t.back} onClick={()=>show(step-1)}><ArrowLeft size={20}/></button>
          <a href={path+'step-'+(step+1)+'.png'} target="_blank" rel="noopener noreferrer">{t.sample}<Maximize2 size={15}/></a>
          <button className="icon-btn" aria-label={t.next} onClick={()=>show(step+1)}><ArrowRight size={20}/></button>
        </div>
      </div>
    </dialog>
  </>
}
