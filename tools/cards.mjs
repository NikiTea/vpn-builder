import {testSite} from '../tests/local.mjs';
import {copyFile} from 'node:fs/promises';

const local=await testSite();
try{
  const page=await local.browser.newPage({viewport:{width:1200,height:630},reducedMotion:'reduce'});
  for(const lang of ['ru','en']){
    await page.goto(local.root+(lang==='en'?'en/':''),{waitUntil:'networkidle'});
    await page.addStyleTag({content:[
      '.shell {padding:0 56px;max-width:none}',
      '.top{height:122px;border:0;position:absolute;top:0;left:55px}',
      '.top .brand{font-size:32px;gap:12px}.top .brand img{width:42px}',
      '.top nav, .version, .actions, .tour, #faq, footer {display:none}',
      'main{height:630px;grid-template-columns:minmax(0,45fr) minmax(0,55fr);column-gap:3%}',
      '.intro{padding:48px 0 0} h1{font-size:74px;font-weight:800;margin:0 0 26px}',
      '.platforms{font-size:22px;margin-top:38px;color:#a2c7ff}',
      '.pitch{font-size:22px;max-width:425px;line-height:1.5}',
      '.visual::after{inset:-21% -10%}.maximize{display:none}'
    ].join(' ' )});
    await page.evaluate(async()=>{
      const badge = document.querySelector('.version');
      document.querySelector('.brand').lastChild.textContent = badge.textContent.trim();
      await document.fonts.ready; await document.querySelector('.preview img').decode()});
    const file='share-'+lang+'.png';
    await page.screenshot({path:'public/'+file});
    await copyFile('public/'+file,'out/'+file);
  }
}finally{await local.stop()}
