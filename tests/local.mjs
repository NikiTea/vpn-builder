import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname,resolve,sep} from 'node:path';
import {chromium} from 'playwright-core';

const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.png':'image/png','.woff2':'font/woff2','.txt':'text/plain','.svg':'image/svg+xml','.xml':'application/xml','.mp4':'video/mp4','.vtt':'text/vtt','.jpg':'image/jpeg'};
const base=resolve('out');
export async function testSite(){
  const server=createServer(async(req,res)=>{
    const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    if(!pathname.startsWith('/vpn-builder/')) return res.writeHead(404).end();
    const file=resolve(base,pathname.slice(13)+(pathname.endsWith('/')?'index.html':''));
    if(!file.startsWith(base+sep))return res.writeHead(403).end();
    try{
      const data=await readFile(file);
      res.setHeader('content-type',types[extname(file)]||'application/octet-stream');
      res.end(data);
    }catch{res.writeHead(404).end()}
  });
  const exe=process.env.CHROME_BIN || ({win32:'C:/Program Files/Google/Chrome/Application/chrome.exe',darwin:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',linux:'/usr/bin/chromium'})[process.platform];
  const browser=await chromium.launch({executablePath:exe,chromiumSandbox:true,headless:true});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const root='http://127.0.0.1:'+server.address().port+'/vpn-builder/';
  return {browser,root,stop:async()=>{await browser.close();server.close()}};
}
