import {path} from '@/lib/product';

export default function MissingPage(){
  return <section style={{padding:'2rem',fontFamily:'system-ui,sans-serif'}}>
    <h1>VPN Builder · 404</h1>
    <p>Страница недоступна · Page unavailable</p>
    <a href={path}>На главную</a> · <a href={path+'en/'}>English home</a>
  </section>
}
