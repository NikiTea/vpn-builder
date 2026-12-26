import {path} from '@/lib/product';
export default function MissingPage(){
  return <div className="shell">
    <h1>Page unavailable</h1>
    <a className="inline-link" href={path+'en/'}>Return to VPN Builder</a>
  </div>
}
