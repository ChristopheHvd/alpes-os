// Parses the home page's "Ajouter une tâche" field: « Projet : tâche » or « Projet — tâche »,
// with a trailing !! (urgent) or ! (important). Shared by the page and lib/quick-task.test.js.
//
// The colon used to count only for a project already on the board, so a new project
// (« Formation : … ») fell into "Sans projet". Now any short label (up to 4 words, no
// digit right before the colon, so « 10:30 » or « RDV 14 : » stay plain text) opens a
// project; a known one keeps its spelling. French typography (space before ":") and
// the English one both work.
export function parseQuickTask(input, knownProjects = []) {
  let t = String(input ?? '').trim(), p = '';
  if (t.endsWith('!!')) { p = 'h'; t = t.slice(0, -2).trim(); } else if (t.endsWith('!')) { p = 'm'; t = t.slice(0, -1).trim(); }
  const known = new Map(knownProjects.filter(Boolean).map(x => [String(x).trim().toLowerCase(), String(x).trim()]));
  const dash = t.split(' — ');
  if (dash.length > 1 && dash[0].trim() && dash.slice(1).join(' — ').trim()) return { t: dash.slice(1).join(' — ').trim(), s: dash[0].trim(), p };
  const m = t.match(/^([^:]+?)\s*:\s+(\S.*)$/);
  if (m) {
    const label = m[1].trim();
    const hit = known.get(label.toLowerCase());
    if (hit) return { t: m[2].trim(), s: hit, p };
    if (label.split(/\s+/).length <= 4 && label.length <= 40 && !/\d$/.test(label)) return { t: m[2].trim(), s: label, p };
  }
  return { t, s: '', p };
}

if (typeof window !== 'undefined') window.parseQuickTask = parseQuickTask;
