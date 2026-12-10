// SwissTransfer links, for files too heavy to attach to a mail (a 44 Mo course deck).
//
// Infomaniak's public SwissTransfer API (v2), the one its own apps use
// (github.com/Infomaniak/multiplatform-SwissTransfer): create a transfer with no
// recipient, which makes it a link; upload each file to the presigned URL the API
// hands out (in chunks past CHUNK_OVER); then close the transfer, which returns
// the link's id. It needs an Infomaniak API token carrying the "swisstransfer"
// scope: credentials/swisstransfer.json, or the mail token if it was given it.
import fs from 'node:fs';
import path from 'node:path';

const API = 'https://swisstransfer.infomaniak.com/api/1';
const LINK = 'https://swisstransfer.infomaniak.com/dl/';
const CHUNK = 50 * 1024 * 1024;
const CHUNK_OVER = 100 * 1024 * 1024;
export const DAYS = 30;
export const DOWNLOADS = 250;

const MIME = { '.pdf': 'application/pdf', '.zip': 'application/zip', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.mp4': 'video/mp4', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.txt': 'text/plain', '.md': 'text/markdown' };

const NO_SCOPE = "le jeton Infomaniak n'a pas le droit « swisstransfer » : crée un jeton avec ce droit (manager.infomaniak.com, Développeur > Tokens API) et mets-le dans credentials/swisstransfer.json, sous la forme {\"token\": \"…\"}";

// `chunk`, `chunkOver`: smaller sizes for tests
export function makeSwissTransfer(credDir, { chunk = CHUNK, chunkOver = CHUNK_OVER } = {}) {
  const read = f => { try { return JSON.parse(fs.readFileSync(path.join(credDir, f), 'utf8')).token || null; } catch (e) { return null; } };
  const token = () => read('swisstransfer.json') ?? read('infomaniak.json');

  async function api(p, { method = 'GET', body } = {}) {
    const t = token();
    if (!t) throw new Error(NO_SCOPE);
    const r = await fetch(`${API}${p}`, { method, headers: { Authorization: `Bearer ${t}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch (e) { data = null; }
    if (r.status === 403 && data?.error?.code === 'all_scopes') throw new Error(NO_SCOPE);
    if (!r.ok || (data && data.result && data.result !== 'success')) throw new Error(`SwissTransfer ${p}: ${r.status} ${data?.error?.description ?? text.slice(0, 300)}`);
    return data?.data ?? data;
  }

  async function put(url, bytes) {
    const r = await fetch(url, { method: 'PUT', body: bytes, headers: { 'content-length': String(bytes.length) } });
    if (!r.ok) throw new Error(`SwissTransfer, envoi du fichier : ${r.status}`);
    return r.headers.get('etag');
  }

  async function upload(transfer, file, abs) {
    const base = `/transfers/${transfer}/files/${file.id}`;
    if (file.size <= chunkOver) {
      await put((await api(base, { method: 'POST' })).url, fs.readFileSync(abs));
      return api(base, { method: 'PATCH' });
    }
    const fd = fs.openSync(abs, 'r'), etags = [];
    try {
      for (let i = 1, at = 0; at < file.size; i++, at += chunk) {
        const bytes = Buffer.alloc(Math.min(chunk, file.size - at));
        fs.readSync(fd, bytes, 0, bytes.length, at);
        const etag = await put((await api(`${base}/chunks/${i}`, { method: 'POST' })).url, bytes);
        etags.push({ etag, chunk_index: i });
      }
    } finally { fs.closeSync(fd); }
    return api(base, { method: 'PATCH', body: { etags } });
  }

  // `files`: absolute paths, already checked by the caller
  async function share({ files, title = null, message = null }) {
    if (!files?.length) throw new Error('aucun fichier à partager');
    const meta = files.map(f => ({ path: path.basename(f), size: fs.statSync(f).size, mime_type: MIME[path.extname(f).toLowerCase()] ?? '' }));
    const t = await api('/transfers', { method: 'POST', body: {
      title: title || null, message: message || null, language: 'fr', expires_in_days: DAYS, max_download: DOWNLOADS, files: meta, recipients: [],
    } });
    try {
      for (const [i, abs] of files.entries()) {
        const f = t.files.find(x => x.path === meta[i].path && !x.done) ?? t.files[i];
        f.done = true;
        await upload(t.id, { id: f.id, size: meta[i].size }, abs);
      }
    } catch (e) {
      await api(`/transfers/${t.id}`, { method: 'PATCH', body: { status: 'failed' } }).catch(() => {});
      throw e;
    }
    const done = await api(`/transfers/${t.id}`, { method: 'PATCH', body: { status: 'completed' } });
    return { lien: LINK + done.link.id, expire: new Date(Date.now() + DAYS * 864e5).toISOString().slice(0, 10), telechargements: DOWNLOADS, fichiers: meta.map(m => m.path) };
  }

  return { status: () => ({ hasToken: !!token() }), share };
}
