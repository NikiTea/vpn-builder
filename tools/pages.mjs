import { readFile, readdir, writeFile } from 'node:fs/promises';
await writeFile('out/.nojekyll', '');
const components = ['react','react-dom','next','lucide-react','framer-motion','motion-utils',
  'motion-dom','@fontsource-variable/manrope','scheduler','@swc/helpers','tslib','tailwindcss'];
const notices = [await readFile('LICENSE','utf8')];
for(const name of components){
  const dir = 'node_modules/'+name;
  const file = (await readdir(dir)).find(n=>/^license(\.md|\.txt)?$/i.test(n));
  if(!file)throw new Error('Missing license for '+name);
  notices.push(name+'\n\n'+await readFile(dir+'/'+file,'utf8'));
}
await writeFile('out/notices.txt',notices.join('\n\n'));
