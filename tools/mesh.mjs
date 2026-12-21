import {writeFile} from 'node:fs/promises';
// Contour lines behind the app window. No client-side animation or external assets.
const paths=Array.from({length:36},(_,n)=>{
  const t=n/35;
  return '<path d="M-50 '+Math.round(85+230*t)+' C160 '+Math.round(-230+t*350)+' 490 '+Math.round(310-t*400)+' 895 '+Math.round(54+t*240)+' M-40 '+Math.round(450-t*210)+' C210 '+Math.round(490+t*250)+' 630 '+Math.round(740-t*250)+' 870 '+Math.round(250+t*175)+'"/>';
});
const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 820 620" preserveAspectRatio="none" fill="none" stroke="url(#ink)" stroke-width=".95"><defs><linearGradient id="ink"><stop stop-color="#5191ff" stop-opacity="0"/><stop offset=".35" stop-color="#5a96fd" stop-opacity=".48"/><stop offset=".72" stop-color="#77bcff" stop-opacity=".53"/><stop offset="1" stop-color="#5074ff" stop-opacity="0"/></linearGradient></defs>'+paths.join('')+'</svg>';
await writeFile('public/mesh.svg',svg);
