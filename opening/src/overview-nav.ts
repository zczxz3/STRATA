import type { Provider } from '../share-format.mjs';

export function dailyMusicUrl(zone?:string | null) {
  const query=new URLSearchParams({view:'sources',browse:'daily'});
  if (zone && /^p\d+$/.test(zone)) query.set('zone',zone);
  return './overview.html?'+query;
}

export function onlineSelectionUrl(zone:string | null) {
  const query=new URLSearchParams({view:'sources',provider:'ne',browse:'album'});
  if (zone && /^p\d+$/.test(zone)) query.set('zone',zone);
  return './overview.html?'+query;
}

export function onlineSearchUrl(title:string,artist:string,provider?:Provider) {
  const query=new URLSearchParams({view:'sources',q:[title,artist].filter(Boolean).join(' ').slice(0,120)});
  if (provider) query.set('provider',provider);
  return './overview.html?'+query;
}

export function previousScreen(fallback = './overview.html') {
  const previous = history.state?.strataPrevious || document.referrer;
  if (previous) {
    const url = new URL(previous, location.href);
    if (url.origin === location.origin && /\/(overview|interactive|music|library|zones)\.html$/.test(url.pathname)
        && url.href !== location.href && history.length > 1) {
      history.back();
      return;
    }
  }
  location.assign(fallback);
}
