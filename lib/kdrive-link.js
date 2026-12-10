// kDrive share links, for files too heavy to attach to a mail (a 44 Mo course deck).
//
// The file is already on the kDrive: the local folder (cfg.drive's parent) is its
// desktop sync. Its path is walked down from the synced root, name by name, to the
// file's id, which then gets a public link that expires. Same API calls as
// Infomaniak's own kDrive MCP server; the token needs the "drive" scope:
// credentials/kdrive.json, or the mail token if it was given it.
import fs from 'node:fs';
import path from 'node:path';

const API = 'https://api.infomaniak.com';
export const DAYS = 30;
const NO_SCOPE = "le jeton Infomaniak n'a pas le droit « drive » : crée un jeton avec le scope drive (manager.infomaniak.com, page Jetons API) et mets-le dans credentials/kdrive.json, sous la forme {\"token\": \"…\"}";

// macOS hands paths in decomposed form, the API in composed form
const same = (a, b) => a.normalize('NFC') === b.normalize('NFC');

// `syncRoot`: the local folder that mirrors the kDrive folder `rootId` (the
// desktop app syncs the private space, id 5, into ~/Documents/Kdrive-AlpesIA)
export function makeKdriveLink(credDir, { driveId, rootId = 5, syncRoot, days = DAYS, now = () => Date.now() } = {}) {
  const read = f => { try { return JSON.parse(fs.readFileSync(path.join(credDir, f), 'utf8')).token || null; } catch (e) { return null; } };
  const token = () => read('kdrive.json') ?? read('infomaniak.json');

  async function api(p, { method = 'GET', body } = {}) {
    const t = token();
    if (!t) throw new Error(NO_SCOPE);
    const r = await fetch(`${API}${p}`, { method, headers: { Authorization: `Bearer ${t}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch (e) { data = null; }
    if (r.status === 403 && data?.error?.code === 'all_scopes') throw new Error(NO_SCOPE);
    if (!r.ok || data?.result !== 'success') {
      const err = new Error(`kDrive ${p.split('?')[0]}: ${r.status} ${data?.error?.description ?? text.slice(0, 300)}`);
      err.code = data?.error?.code;
      throw err;
    }
    return data;
  }

  async function child(dir, name) {
    for (let cursor = null; ;) {
      const page = await api(`/3/drive/${driveId}/files/${dir}/files${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`);
      const hit = page.data.find(f => same(f.name, name));
      if (hit) return hit;
      if (!page.has_more || !page.cursor) return null;
      cursor = page.cursor;
    }
  }

  async function idOf(abs) {
    const rel = path.relative(fs.realpathSync(syncRoot), abs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`fichier hors du kDrive synchronisé : ${abs}`);
    let id = rootId;
    for (const name of rel.split(path.sep)) {
      const f = await child(id, name);
      if (!f) throw new Error(`« ${name} » introuvable sur le kDrive (pas encore synchronisé ?)`);
      id = f.id;
    }
    return id;
  }

  // `file`: an absolute path, already checked by the caller
  async function share(file) {
    if (!driveId || !syncRoot) throw new Error('config.json : kdrive.driveId ou drive manquant');
    const id = await idOf(fs.realpathSync(file));
    const until = Math.floor(now() / 1000) + days * 86400;
    let link;
    try {
      link = (await api(`/2/drive/${driveId}/files/${id}/link`, { method: 'POST', body: { right: 'public', can_download: true, can_edit: false, can_request_access: false, valid_until: until } })).data;
    } catch (e) {
      // a file shared before keeps its link: give it the new deadline
      if (!/already/i.test(e.code ?? '')) throw e;
      await api(`/2/drive/${driveId}/files/${id}/link`, { method: 'PUT', body: { right: 'public', can_download: true, valid_until: until } });
      link = (await api(`/2/drive/${driveId}/files/${id}/link`)).data;
    }
    return { lien: link.url, expire: new Date(until * 1000).toISOString().slice(0, 10), fichier: path.basename(file) };
  }

  return { status: () => ({ hasToken: !!token() }), share };
}
