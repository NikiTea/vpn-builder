import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir,open as openFile,unlink} from 'node:fs/promises';
import {AxeBuilder} from '@axe-core/playwright';
import {testSite} from './local.mjs';

let server;
before(async()=>{server=await testSite();await mkdir('.work',{recursive:true})});
after(async()=>await server?.stop());
const {assets,version}=JSON.parse(await readFile('lib/release.json','utf8'));
test('static links, social images and download without JavaScript',async()=>{
  const page=await server.browser.newPage({javaScriptEnabled:false});
  try{
    for(const lang of ['ru','en']){
      const suffix=lang==='ru'?'':'en/';
      await page.goto(server.root+suffix);
      assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'),'https://nikitea.github.io/vpn-builder/'+suffix);
      assert.equal(await page.locator('.download').getAttribute('href'),'https://github.com/NikiTea/vpn-builder/releases/latest');
      assert.equal(await page.locator('meta[property="og:image"]').getAttribute('content'),'https://nikitea.github.io/vpn-builder/share-'+lang+'.png');
      assert.equal(assets.length,15);
      assert.match(await page.locator('h1').innerText(),/VPN[\s\S]*4/);
      assert.match(await page.locator('.terms').innerText(),/Cloudflare.*Gcore/);
      assert.equal(await page.locator('.terms a').getAttribute('href'),'https://www.cloudflare.com/terms/');
      assert.equal(await page.locator('a[href$="/discussions/1"]').count()>0,true);
      assert.doesNotMatch(await readFile('out/'+suffix+'index.html','utf8'),/this page could not be found/i);
      const pic=await readFile('out/share-'+lang+'.png');
      assert.equal(pic.readUInt32BE(16),1200);
      assert.equal(pic.readUInt32BE(20),630);
      assert.ok((await readFile('out/notices.txt','utf8')).includes('Manrope'));
      await page.goto(server.root+suffix+'verify/');
      assert.equal(await page.locator('.check-intro .verify').isVisible(),false);
      assert.equal(await page.locator('.terminal dd code').count(),3);
      assert.equal(await page.locator('.download').getAttribute('href'),'https://github.com/NikiTea/vpn-builder/releases/latest');
    }
  }finally{await page.close()}
});
async function clean(page) {
 const result=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
 assert.deepEqual(result.violations.map(v=>[v.id,v.nodes.slice(0,4).map(n=>n.target)]),[]);
}
async function open(locale,width=1280) {
  const context=await server.browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});
  const page=await context.newPage();
  page.setDefaultTimeout(4500);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())});
  page.on('response',r=>{if(!r.ok())errors.push(r.status()+' '+r.url())});
  await page.route('**/*',route=>{
    if(route.request().url().startsWith(server.root))return route.continue();
    errors.push('Unexpected request: '+route.request().url());
    return route.abort();
  });
  await page.goto(server.root+(locale==='ru'?'':'en/'),{waitUntil:'networkidle'});
  await page.evaluate(()=>document.fonts.ready);
  assert.equal(await page.locator('html').getAttribute('lang'),locale);
  return {page,errors};
}
for(const locale of ['ru','en']){
  test(locale+' verification guide, movie and manual commands',async()=>{
    const {page,errors}=await open(locale,390);
    try{
      await page.locator('#faq a[href$="verify/"]').click();
      await page.waitForLoadState('networkidle');
      const base=locale==='ru'?'':'en/';
      assert.equal(page.url(),server.root+base+'verify/');
      assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'),'https://nikitea.github.io/vpn-builder/'+base+'verify/');
      await clean(page);
      for(const size of [320,360,390,640,768,850,940,1024,1280,1920]){
        await page.setViewportSize({width:size,height:900});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Overflow at '+size);
        if([390,1280].includes(size))await page.screenshot({path:'.work/'+locale+'-verify-'+size+'.png'});
      }
      const main=page.locator('.check-intro');
      await main.locator('summary').focus();
      await page.keyboard.press('Tab');
      assert.equal(await main.locator('button:focus-visible').count(),1);
      await main.locator('input').setInputFiles({name:'truncated',mimeType:'application/octet-stream',buffer:Buffer.from('abc')});
      await main.locator('.size').waitFor();
      for(const s of await page.locator('.terminal dd code').allTextContents())assert.ok(assets.some(a=>s.includes(a.name)));
      const movie=page.locator('.check-movie video');
      assert.equal(await movie.getAttribute('src'),'/vpn-builder/verify-1.3.3-'+locale+'.mp4');
      assert.equal(await movie.getAttribute('preload'),'none');
      assert.equal(await movie.getAttribute('autoplay'),null);
      await movie.evaluate(async el=>{el.textTracks[0].mode='hidden';el.muted=true;await el.play()});
      await page.waitForFunction(()=>document.querySelector('video').currentTime>0.1);
      const data=await movie.evaluate(el=>{el.pause();return [el.duration,el.videoWidth,el.videoHeight,el.textTracks[0].cues?.length]});
      assert.deepEqual(data,[24,1080,1920,6]);
      await page.locator('.check-movie summary').click();
      assert.equal(await page.locator('#movie-text').isVisible(),true);
      const sample={size:155633746}; // Recorded v1.3.3 Portable example
      const transcript=(await page.locator('#movie-text').innerText()).replace(/[ ,\u00a0]/g,'');
      assert.ok(transcript.includes(String(sample.size)));
      const caption=await movie.evaluate(el=>el.textTracks[0].cues[0].text);
      assert.ok(caption.replace(/[ ,\u00a0]/g,'').includes(String(sample.size)));
      await page.locator('.download').click();
      await page.locator('dialog[open]').waitFor();
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.download:focus').count(),1);
      assert.deepEqual(errors,[]);
    } finally {await page.context().close()}
  });
  test(locale+' local file checks, recovery, cancellation and feedback',async()=>{
    const {page,errors}=await open(locale,locale==='ru'?320:1280);
    const bogus='.work/size-only-'+locale+'-'+process.pid+'.testdata';
    const target=assets.find(file=>file.name.includes('Portable'));
    const handle=await openFile(bogus,'wx');
    try{
      await handle.truncate(target.size);
    }finally{await handle.close()}
    try{
      await page.locator('.download').click();
      const dialog=page.locator('dialog.downloads');
      const verify=dialog.locator('.verify');
      const input=verify.locator('input');
      await verify.locator('summary').focus();
      await page.keyboard.press('Enter');
      await verify.locator('button').waitFor();
      await page.keyboard.press('Tab');
      assert.equal(await verify.locator('button:focus-visible').count(),1);
      assert.equal(await dialog.locator('a[href$="/discussions/1"]').getAttribute('href'),
        'https://github.com/NikiTea/vpn-builder/discussions/1');
      const requests=[];
      page.on('request',req=>requests.push(req.url()));
      await page.context().setOffline(true);
      await input.setInputFiles({name:'partial.testdata',mimeType:'application/octet-stream',buffer:Buffer.from('incomplete')});
      await verify.locator('.size').waitFor();
      assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth));
      // Simulate a file removed after the picker closed. Restore the original reader immediately.
      await page.evaluate(()=>{
        const read=Blob.prototype.arrayBuffer;
        Blob.prototype.arrayBuffer=function(){
          Blob.prototype.arrayBuffer=read;
          return Promise.reject(new DOMException('Unavailable','NotReadableError'));
        };
      });
      await input.setInputFiles(bogus);
      await verify.locator('.error').waitFor();
      await input.setInputFiles(bogus);
      await verify.locator('.running').waitFor();
      await verify.locator('button').click();
      await verify.locator('.stopped').waitFor();
      await input.setInputFiles(bogus);
      await verify.locator('.mismatch').waitFor({timeout:30000});
      assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth));
      assert.equal(await input.evaluate(el=>el.files.length),0);
      if(process.env.PORTABLE_TEST_FILE){
        await input.setInputFiles(process.env.PORTABLE_TEST_FILE);
        await verify.locator('.match').waitFor({timeout:30000});
        assert.equal(await verify.locator('code').innerText(),target.name);
        await verify.locator('code').scrollIntoViewIfNeeded();
        await page.screenshot({path:'.work/'+locale+'-checked.png'});
        assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth));
      }
      assert.deepEqual(requests,[]);
      await page.context().setOffline(false);
      await clean(page);
      await page.keyboard.press('Escape');
      await page.locator('.download').click();
      await verify.locator('.idle').waitFor({state:'attached'});
      assert.deepEqual(errors,[]);
    }finally{await page.context().close(); await unlink(bogus)}
  });
  test(locale+' profile guide on phone and desktop',async()=>{
    const {page,errors}=await open(locale,390);
    try{
      await page.locator('#faq a[href$="profiles/"]').click();
      await page.waitForLoadState('networkidle');
      const base=locale==='ru'?'':'en/';
      assert.equal(page.url(),server.root+base+'profiles/');
      assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'),'https://nikitea.github.io/vpn-builder/'+base+'profiles/');
      await clean(page);
      for(const width of [320,390,640,768,940,1280]){
        await page.setViewportSize({width,height:840});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Profile guide at '+width);
        if([390,1280].includes(width))await page.screenshot({path:'.work/'+locale+'-profiles-'+width+'.png'});
      }
      await page.locator('.download').click();
      await page.locator('.downloads').waitFor({state:'visible'});
      await page.keyboard.press('Escape');
      assert.deepEqual(errors,[]);
    }finally{await page.context().close()}
  });
  test(locale+' navigation, keyboards and all release assets',async()=>{
    const {page,errors}=await open(locale);
    try{
      await page.screenshot({path:'.work/'+locale+'-desktop.png',fullPage:true});
      await clean(page);
      await page.keyboard.press('Tab');
      assert.ok(await page.locator('.skip:focus-visible').count());
      await page.keyboard.press('Enter');
      await page.locator('.download').focus();
      await page.keyboard.press('Enter');
      const picker=page.locator('dialog.downloads');
      await picker.waitFor({state:'visible'});
      await clean(page);
      const urls=new Set();
      for(const os of ['Windows','macOS','Linux']){
        await picker.getByRole('button',{name:os,exact:true}).click();
        for(const format of os==='Linux'?['AppImage','deb','rpm','pacman','tar.gz']:['']){
          if(format)await picker.locator('select').selectOption(format);
          for(const row of await picker.locator('li').all()){
            const name=await row.locator('small').innerText();
            const file=assets.find(entry=>entry.name===name);
            assert.ok(file,name);
            const url=await row.locator('a').getAttribute('href');
            assert.equal(url,'https://github.com/NikiTea/vpn-builder/releases/download/v'+version+'/'+name);
            assert.equal(await row.locator('code').textContent(),file.sha);
            urls.add(url);
          }
        }
      }
      assert.equal(urls.size,assets.length);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.download:focus').count(),1);
      await page.locator('.preview').click();
      const gallery=page.locator('.gallery');
      for(const i of [4,1,2,3]){
        await gallery.locator('img[src$="step-'+i+'.png"]').waitFor({state:'visible'});
        await gallery.locator('img').evaluate(img=>img.decode());
        assert.ok(await gallery.locator('img').evaluate(img=>img.naturalWidth===Number(img.getAttribute('width')) && img.naturalHeight===Number(img.getAttribute('height'))));
        if(i===1||i===4)await clean(page);
        await page.keyboard.press('ArrowRight');
      }
      await page.keyboard.press('Escape');
      for(const button of await page.locator('.steps button').all()){
        await button.click();
        await gallery.locator('header button').click();
      }
      await page.locator('#faq summary').first().click();
      assert.equal(await page.locator('#faq details[open]').count(),1);
      assert.deepEqual(errors,[]);
    }finally{await page.context().close()}
  });
  test(locale+' responsive layouts',async()=>{
    const {page,errors}=await open(locale,390);
    try{
      for(const width of [320,360,390,460,510,640,768,920,980,1100,1121,1280,1440,1920]){
        await page.setViewportSize({width,height:width<600?750:960});
        if([390,768,980].includes(width))await page.screenshot({path:'.work/'+locale+'-'+width+'.png',fullPage:true});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Overflow at '+width);
        assert.ok(await page.evaluate(()=>document.querySelector('h1').getBoundingClientRect().height/parseFloat(getComputedStyle(document.querySelector('h1')).lineHeight)<2.1),'Headline wrap at '+width);
        if(width===390||width===320){
          await page.locator('.download').click();
          await page.locator('dialog.downloads summary').first().click();
          assert.ok(await page.locator('dialog.downloads').evaluate(d=>d.scrollWidth<=d.clientWidth));
          if(width===390)await page.screenshot({path:'.work/'+locale+'-downloads.png'});
          await page.locator('dialog.downloads header button').click();
        }
      }
      assert.deepEqual(errors,[]);
    } finally {await page.context().close()}
  });
}

test('feedback is optional and displays only a known source, never arbitrary URL values',async()=>{
  for(const key of ['producthunt','unknown%40example.org','__proto__','constructor']){
    const page=await server.browser.newPage({viewport:{width:360,height:760}});
    try{
      await page.goto(server.root+'en/?utm_source='+key+'&email=private',{waitUntil:'networkidle'});
      await page.locator('.download').click();
      await page.locator('.launch-report summary').click();
      const sample=page.locator('.launch-report .example');
      if(key==='producthunt')await sample.filter({hasText:'Product Hunt'}).waitFor();
      const text=await sample.innerText();
      assert.equal(text.includes('Product Hunt'),key==='producthunt');
      assert.doesNotMatch(text,/private|example.org|constructor|__proto__/);
      assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
      assert.equal(await page.locator('.downloads').evaluate(d=>d.scrollWidth<=d.clientWidth),true);
    }finally{await page.close()}
  }
});
