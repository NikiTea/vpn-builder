import {path} from '@/lib/product';
export default function MissingPage(){
  return <div className="shell">
    <h1>Страница недоступна</h1>
    <a className="inline-link" href={path}>Вернуться к VPN Builder</a>
  </div>
}
