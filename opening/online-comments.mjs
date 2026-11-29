import {validId} from './music-providers.mjs';

export const commentPageSize = 20;
const maxOffset = 999999, maxPage = 99999;
// QQ Music occasionally includes an extra hot comment beyond the requested limit.
const maxCommentRows = commentPageSize * 2;
const cursorText = /^[\x21-\x7e]{1,256}$/;

export function validKuGouAudioId(id) {
  return typeof id === 'string' && /^[1-9]\d{0,23}$/.test(id);
}

export function readCommentQuery(provider, query) {
  const sorts = provider === 'kg' ? ['default'] : ['hot','latest'];
  const id = query.get('id'), sort = query.get('sort') ?? sorts[0], cursor = query.get('cursor') ?? '';
  if (!validId(provider, id) || !sorts.includes(sort)) return null;
  if (provider === 'qq' && sort === 'latest') {
    if (!cursor) return {id, sort, cursor, page:0, marker:''};
    const parts = /^([1-9]\d{0,4}):(.+)$/.exec(cursor);
    return parts && cursorText.test(parts[2]) ? {id, sort, cursor, page:Number(parts[1]), marker:parts[2]} : null;
  }
  if (cursor && !/^\d{1,6}$/.test(cursor)) return null;
  const offset = Number(cursor);
  if (provider === 'kg' && offset % commentPageSize) return null;
  return {id, sort, cursor, offset};
}

export function nextCommentOffset(offset, more) {
  const next = offset + commentPageSize;
  return more === true && next <= maxOffset ? String(next) : null;
}

export function nextCommentMarker(page, marker, more) {
  return (more === true || more === 1) && page < maxPage && typeof marker === 'string' && cursorText.test(marker)
    ? `${page + 1}:${marker}` : null;
}

function number(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

export function commentPage(items, fields, nextCursor) {
  if (!Array.isArray(items)) throw Error('Invalid comment response');
  const seen = new Set(), comments = [];
  for (const item of items.slice(0, maxCommentRows)) {
    if (!item || typeof item !== 'object') continue;
    const {id, author, text, time, likes} = fields(item);
    const key = typeof id === 'string' || Number.isSafeInteger(id) ? String(id) : '';
    const content = typeof text === 'string' ? text.trim() : '';
    if (!cursorText.test(key) || !content || seen.has(key)) continue;
    seen.add(key);
    comments.push({
      id:key,
      author:typeof author === 'string' ? author.trim().slice(0, 120) : '',
      text:content.slice(0, 4000),
      time:number(time),
      likes:number(likes),
    });
  }
  return {comments, nextCursor:items.length ? nextCursor : null};
}
