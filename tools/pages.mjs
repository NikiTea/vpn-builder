import { readFile, readdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
await writeFile('out/.nojekyll', '');
const components = ['react','react-dom','next','lucide-react','framer-motion','motion-utils',
  'motion-dom','@fontsource-variable/manrope','scheduler','@swc/helpers','tailwindcss','@noble/hashes'];
// The optional WASM build tools may install tslib locally or hoist it.
for (const name of ['tslib','@tailwindcss/oxide-wasm32-wasi/node_modules/tslib']){
  if(existsSync('node_modules/'+name))components.push(name);
}
const notices = [await readFile('LICENSE','utf8')];
for(const name of components){
  const dir = 'node_modules/'+name;
  const file = (await readdir(dir)).find(n=>/^license(\.md|\.txt)?$/i.test(n));
  if(!file)throw new Error('Missing license for '+name);
  notices.push(name+'\n\n'+await readFile(dir+'/'+file,'utf8'));
}
await writeFile('out/notices.txt',notices.join('\n\n'));
