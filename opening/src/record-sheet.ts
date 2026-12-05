import { action, node } from './archive-info';
import './record-sheet.css';

export function recordHeader(titleId:string, close?:()=>void) {
  const header=node('header','','record-head');
  const title=node('h2','','record-title');
  title.id=titleId;
  header.append(title);
  if(close) {
    const button=action('×',close);
    button.setAttribute('aria-label','关闭');
    button.className='record-close';
    header.append(button);
  }
  return {header,setTitle(label:string){title.textContent=label;}};
}

