import {catalogSites} from './catalog-sites.mjs';
// These keys and track IDs are persisted in foobar playlists and STRATA shares.
export const musicProviders = {
  ne: { name: '网易云音乐', account: 'netease', trackId: /^\d{1,20}$/, daily: true, comments: true },
  qq: { name: 'QQ 音乐', account: 'qq', trackId: /^[A-Za-z0-9]{1,40}$/, daily: true, comments: true },
  kg: { name: '酷狗概念版', account: 'kugou', trackId: /^[a-f0-9]{32}$/i, daily: true, comments: true },
};

/** @param {unknown} key @returns {key is keyof typeof musicProviders} */
export function isMusicProvider(key) {
  return typeof key === 'string' && Object.hasOwn(musicProviders, key);
}

export function providerName(key) {
  return isMusicProvider(key) ? musicProviders[key].name : Object.hasOwn(catalogSites,key) ? catalogSites[key][0] : '';
}

export function validId(provider, id) {
  return isMusicProvider(provider) && typeof id === 'string' && musicProviders[provider].trackId.test(id);
}
