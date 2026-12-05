// Catalogs and their public search pages. Native track IDs continue to use music-providers.mjs.
export const catalogSites = {
  ne: ['网易云音乐','https://music.163.com/#/search/m/?s='],
  qq: ['QQ 音乐','https://y.qq.com/n/ryqq/search?w='],
  kg: ['酷狗音乐','https://www.kugou.com/yy/html/search.html#searchType=song&searchKeyWord='],
  kuwo: ['酷我音乐','https://www.kuwo.cn/search/list?key='],
  migu: ['咪咕音乐','https://music.migu.cn/v3/search?keyword='],
  streetvoice: ['街声','https://streetvoice.com/search/?type=song&q='],
  bili: ['哔哩哔哩','https://search.bilibili.com/all?keyword='],
  jio: ['JioSaavn','https://www.jiosaavn.com/search/song/'],
  audius: ['Audius','https://audius.co/search/tracks?query='],
  fma: ['Free Music Archive','https://freemusicarchive.org/search/?quicksearch='],
  oga: ['OpenGameArt','https://opengameart.org/art-search-advanced?field_art_type_tid%5B0%5D=12&keys='],
  commons: ['维基共享','https://commons.wikimedia.org/wiki/Special:MediaSearch?type=audio&search='],
  ccmixter: ['ccMixter','https://ccmixter.org/search?search_text='],
  fivesing: ['5sing 原创','https://5sing.kugou.com/go/search/search?k='],
  qianqian: ['千千音乐','https://music.91q.com/search?word='],
  jamendo: ['Jamendo','https://www.jamendo.com/search/tracks?q='],
  soundcloud: ['SoundCloud','https://soundcloud.com/search/sounds?q='],
  bodian: ['波点音乐','https://bodian.kuwo.cn/'],
};
export function catalogPage(id, keyword) {
  return id === 'bodian' ? catalogSites.bodian[1] : catalogSites[id][1] + encodeURIComponent(keyword);
}
