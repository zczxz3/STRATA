import { action, node } from './archive-info';
import './record-sheet.css';
import {fieldSwitch} from './field-mode';

// The projected image carries only visible type. Controls and accessible names live on the front plane.
export function printValue(element:HTMLElement, value:string) {
  element.textContent=value;
  element.dataset.projection=value;
}

export function recordHeader(titleId:string, close?:()=>void) {
  const header=node('header','','record-head');
  const title=node('h2','','record-title'), english=node('b'), chinese=node('span');
  title.id=titleId;
  english.lang='en';english.setAttribute('aria-hidden','true');
  title.append(english,chinese);header.append(title);
  const tools=node('div','','record-tools');tools.append(fieldSwitch());header.append(tools);
  if(close) {
    const button=action('关闭',close);
    button.className='record-close';tools.append(button);
  }
  function setTitle(label:string, translation:string) {
    chinese.textContent=label;printValue(english,translation);
  }
  return {header,setTitle};
}
