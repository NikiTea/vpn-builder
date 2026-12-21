import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import release from './release.json';

type Verdict = {kind:'match'; name:string} | {kind:'size' | 'mismatch'};

// Bound memory and give the browser a chance to process input between chunks.
const chunkSize = 1024 * 1024;
export async function verifyDownload(
  file:Blob, signal:AbortSignal, progress:(percent:number)=>void
):Promise<Verdict>{
  const candidates = release.assets.filter(asset=>asset.size===file.size);
  if(!candidates.length) return {kind:'size'};
  const hash=sha256.create();
  try{
    for(let start=0;start<file.size;start+=chunkSize){
      signal.throwIfAborted();
      const end=Math.min(start+chunkSize,file.size);
      const bytes=await file.slice(start,end).arrayBuffer();
      signal.throwIfAborted();
      hash.update(new Uint8Array(bytes));
      progress(Math.floor(100*end/file.size));
    }
    const digest=bytesToHex(hash.digest());
    const match=candidates.find(asset=>asset.sha===digest);
    return match?{kind:'match',name:match.name}:{kind:'mismatch'};
  }finally{hash.destroy()}
}
