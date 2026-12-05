import './share-entry';
import './settings-panel.css';
import './quiet-navigation.css';
import { mountDesktopLyrics } from './desktop-lyrics';
import { fieldSwitch } from './field-mode';
import { playerBlurSetting } from './music-focus';
import { openMusicSettings } from './settings-categories';
const pages = [
  { id: 'zones', label: '音乐分区', en: 'Zones', href: './overview.html' },
  { id: 'shelf', label: '专辑架', en: 'Albums', href: './library.html' },
  { id: 'player', label: '播放器', en: 'Player', href: './music.html' },
  { id: 'sources', label: '音源', en: 'Sources', href: './overview.html?view=sources' },
  { id: 'profile', label: '个人档案', en: 'Identity', href: './interactive.html?view=identity' },
] as const;

type Page = typeof pages[number]['id'];
const compactLabels:Record<Page,string>={zones:'分区',shelf:'专辑',player:'播放器',sources:'音源',profile:'档案'};
type Navigate = (page: Page, href: string) => boolean;
let navigation: ReturnType<typeof buildNavigation> | undefined;

export function showPageNavigation(page: Page, navigate?: Navigate) {
  navigation ??= buildNavigation();
  navigation.show(page, navigate);
}
export function hidePageNavigation() { navigation?.hide(); }

function buildNavigation() {
  const bar = document.createElement('header');
  bar.className = 'page-nav-bar';
  const menu = document.createElement('nav');
  menu.className = 'page-jump';
  menu.id = 'page-jump';
  menu.popover = 'auto';
  menu.setAttribute('aria-label', '快速切换页面');
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
  bar.innerHTML = `<button type="button" class="shelf-settings-open page-settings-open" aria-controls="page-settings" aria-haspopup="dialog"><span class="settings-sliders" aria-hidden="true"></span>设置</button>
    <div class="page-nav-actions">
      <button type="button" class="nav-lyrics" id="desktop-lyrics-toggle" aria-pressed="false" hidden>桌面歌词</button>
      <button type="button" class="nav-lyrics" id="desktop-lyrics-lock" hidden>锁定位置</button>
      <button type="button" class="page-jump-trigger" aria-controls="page-jump" aria-expanded="false"
        aria-keyshortcuts="Control+K Meta+K" aria-label="快速切换页面" title="快速切换页面，也可以在空白处右键"><kbd>${shortcut}</kbd></button>
      <span id="desktop-lyrics-notice" role="status" hidden><span></span> <button type="button">重试</button></span>
    </div>`;
  menu.innerHTML = '<div class="page-jump-heading">切换页面</div>'+pages.map((page,i)=>
    `<a href="${page.href}" data-page="${page.id}" aria-label="${page.label}"><span>${page.label}</span><small lang="en">${page.en}</small><kbd>${i+1}</kbd></a>`
  ).join('');
  document.body.prepend(bar);
  const settings=document.createElement('dialog');
  settings.id='page-settings';
  settings.setAttribute('aria-labelledby','page-settings-title');
  settings.innerHTML=`<header><h2 id="page-settings-title">音乐盒设置</h2><button type="button" data-close autofocus aria-label="关闭设置">×</button></header>
    <div class="settings-grid">
      <section class="settings-general"><h3>显示与歌词</h3><div class="settings-display"></div></section>
    </div>`;
  document.body.append(menu,settings);
  const grid=settings.querySelector<HTMLElement>('.settings-grid')!;
  const settingsTrigger=bar.querySelector<HTMLButtonElement>('.page-settings-open')!;
  const primary=document.createElement('nav');
  primary.className='primary-pages';
  primary.setAttribute('aria-label','主要页面');
  primary.innerHTML=pages.map(page=>`<a href="${page.href}" data-page="${page.id}" aria-label="${page.label}">${compactLabels[page.id]}</a>`).join('');
  settingsTrigger.before(primary);
  const parked=new Map<HTMLElement,Comment>();
  function restoreControls() {
    for(const [element,marker] of parked)marker.replaceWith(element);
    parked.clear();
    for(const section of grid.querySelectorAll('[data-context-section]'))section.remove();
  }
  function closeSettings() {
    if(settings.open)settings.close();
    restoreControls();
  }
  function openSettings() {
    const groups=new Map<string,HTMLElement>();
    for(const control of document.querySelectorAll<HTMLElement>('[data-settings-page="'+current+'"]')) {
      if(control.hidden || control.closest('[hidden]'))continue;
      const label=control.dataset.settingsGroup!;
      let section=groups.get(label);
      if(!section){
        section=document.createElement('section');section.dataset.contextSection='';
        const h=document.createElement('h3');h.textContent=label;section.append(h);
        grid.insertBefore(section,grid.querySelector('.settings-general'));groups.set(label,section);
      }
      const marker=document.createComment('settings control');
      parked.set(control,marker);control.before(marker);section.append(control);
    }
    openMusicSettings(settings,current);
  }
  settingsTrigger.onclick=openSettings;
  settings.querySelector<HTMLButtonElement>('[data-close]')!.onclick=closeSettings;
  settings.addEventListener('close',()=>{if(!settings.open)restoreControls();});
  settings.addEventListener('click',event=>{
    if(event.target instanceof Element && event.target.closest('button,a')?.closest('[data-settings-done]'))closeSettings();
    else if(event.target===settings) {
      const box=settings.getBoundingClientRect();
      if(event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom)closeSettings();
    }
  },true);
  const trigger = bar.querySelector<HTMLButtonElement>('.page-jump-trigger')!;
  const actions = bar.querySelector<HTMLElement>('.page-nav-actions')!;
  const appearance=fieldSwitch();
  const playerBlur=playerBlurSetting();
  actions.prepend(appearance,playerBlur);
  const desktopLyrics = mountDesktopLyrics(actions);
  const items = Array.from(menu.querySelectorAll('a'));
  const all = [...bar.querySelectorAll('a'), ...items];
  let current: Page;
  let visit: Navigate | undefined;
  let lastFocus: HTMLElement | null = null;

  const isOpen = () => menu.matches(':popover-open');
  function close(restore = false) {
    if (!isOpen()) return;
    menu.hidePopover();
    if (restore && lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
  }
  function open(x?: number, y?: number) {
    if (bar.hidden || document.querySelector('dialog[open]')) return;
    if (!isOpen()) {
      lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      menu.showPopover();
    }
    const rect = menu.getBoundingClientRect();
    const position = (value: number | undefined, size: number, available: number) =>
      Math.max(8, Math.min(value ?? (available-size)/2, available-size-8));
    menu.style.left = position(x, rect.width, document.documentElement.clientWidth) + 'px';
    menu.style.top = position(y, rect.height, window.innerHeight) + 'px';
    items.find(a => a.dataset.page === current)?.focus({ preventScroll: true });
  }
  function activate(event: MouseEvent) {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[data-page]');
    if (!link) return;
    closeSettings();close();
    if (link.href === location.href || visit?.(link.dataset.page as Page, link.href)) event.preventDefault();
  }
  menu.addEventListener('click', activate);
  primary.addEventListener('click',activate);
  trigger.addEventListener('click', () => open());
  menu.addEventListener('toggle', () => trigger.setAttribute('aria-expanded', String(isOpen())));
  menu.addEventListener('focusout', event => {
    if (event.relatedTarget instanceof Element && !menu.contains(event.relatedTarget)) close();
  });
  document.addEventListener('contextmenu', event => {
    if (bar.hidden || event.defaultPrevented || event.shiftKey || event.pointerType === 'touch' || document.querySelector('dialog[open]')) return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest('a,input,textarea,select,[contenteditable],img,video') ||
        getSelection()?.toString()) return;
    event.preventDefault();
    open(event.clientX, event.clientY);
  });
  window.addEventListener('keydown', event => {
    if (bar.hidden || event.isComposing || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    const key = event.key;
    const shortcutPressed = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && key.toLowerCase() === 'k';
    if (shortcutPressed) {
      if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]')) return;
      event.preventDefault();
      if (!event.repeat) { if (isOpen()) close(true); else open(); }
      return;
    }
    if (!isOpen() || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const i = items.findIndex(link => link === document.activeElement);
    if (key === 'Escape') close(true);
    else if (key === 'ArrowDown' || key === 'ArrowUp') items[(i + (key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
    else if (key === 'Home') items[0].focus();
    else if (key === 'End') items.at(-1)!.focus();
    else if (/^[1-9]$/.test(key) && items[Number(key)-1]) items[Number(key)-1].click();
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  window.addEventListener('resize', () => close());
  window.addEventListener('pagehide', () => close());
  return {
    show(page: Page, navigate?: Navigate) {
      if(current!==page)closeSettings();
      current = page;
      document.documentElement.dataset.page=page;
      visit = navigate;
      const headerActions=page==='shelf'?document.getElementById('shelf-header-actions') || settingsTrigger:settingsTrigger;
      if(primary.nextElementSibling!==headerActions)headerActions.before(primary);
      const display=page==='shelf' ? document.getElementById('shelf-display-actions') : null;
      const target=display || settings.querySelector('.settings-display')!;
      if(actions.parentElement!==target)target.prepend(actions);
      bar.hidden = false;
      desktopLyrics.setVisible(true);
      document.documentElement.classList.add('has-page-navigation');
      for (const link of all) {
        if (link.dataset.page === page) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      }
    },
    hide() {
      closeSettings();close();
      delete document.documentElement.dataset.page;
      bar.hidden = true;
      desktopLyrics.setVisible(false);
      document.documentElement.classList.remove('has-page-navigation');
    },
  };
}





