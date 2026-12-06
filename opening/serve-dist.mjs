import { createReadStream, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';

const mime = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.woff':'font/woff', '.woff2':'font/woff2', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.png':'image/png',
  '.webp':'image/webp', '.svg':'image/svg+xml', '.wav':'audio/wav', '.flac':'audio/flac', '.m4a':'audio/mp4',
  '.mp3':'audio/mpeg', '.ogg':'audio/ogg', '.txt':'text/plain; charset=utf-8', '.gz':'application/gzip',
};

export function staticFiles(directory) {
  const root = resolve(directory);
  return function serve(req, res) {
    if (!['GET','HEAD'].includes(req.method)) return res.writeHead(405, {Allow:'GET, HEAD'}).end();
    let name;
    try { name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
    catch { return res.writeHead(400).end(); }
    if (/[\\:\x00]/.test(name)) return res.writeHead(400).end();
    const path = resolve(root, '.' + (name === '/' ? '/index.html' : name));
    const type = mime[extname(path)];
    if (!path.startsWith(root + sep) || !type) return res.writeHead(404).end();
    let info;
    try { info = statSync(path, {throwIfNoEntry:false}); }
    catch { return res.writeHead(404).end(); }
    if (!info?.isFile()) return res.writeHead(404).end();
    const size = info.size;
    const headers = {'Content-Type':type, 'Accept-Ranges':'bytes', 'Content-Length':size, 'X-Content-Type-Options':'nosniff'};
    let start = 0, end = size - 1, status = 200;
    const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
    if (range && (range[1] || range[2])) {
      start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      if (range[1] && range[2]) end = Math.min(end, Number(range[2]));
      if (start > end) return res.writeHead(416, {'Content-Range':'bytes */' + size}).end();
      headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
      headers['Content-Length'] = end - start + 1;
      status = 206;
    }
    res.writeHead(status, headers);
    if (req.method === 'HEAD' || !size) return res.end();
    const file = createReadStream(path, {start, end});
    res.on('close', () => file.destroy());
    file.on('error', () => res.destroy());
    file.pipe(res);
  };
}
