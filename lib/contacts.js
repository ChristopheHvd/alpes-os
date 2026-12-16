// Infomaniak address book (Contacts, the « pim » API that the Mail apps use), read only.
// Same token as the mail, or one with the « contacts » scope. Each contact comes back with
// its emails and how many times each was written to, so the most used address leads.
const SOURCES = [
  'https://mail.infomaniak.com/api/pim/contact/all?with=emails,details,others,contacted_times&filters=has_email',
  'https://contacts.infomaniak.com/api/pim/contact/all?with=emails,phones,others',
];

const fold = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const asEmail = e => (typeof e === 'string' ? e : e?.value ?? e?.email ?? '').trim();
const asPhone = p => (typeof p === 'string' ? p : p?.value ?? p?.number ?? '').trim();

export function shape(c) {
  const times = c.contacted_times ?? {};
  const emails = [...new Set((c.emails ?? []).map(asEmail).filter(Boolean))]
    .map(e => ({ email: e, ecrits: times[e] ?? times[e.toLowerCase()] ?? 0 }))
    .sort((a, b) => b.ecrits - a.ecrits);
  const nom = (c.name || [c.firstname, c.lastname].filter(Boolean).join(' ')).trim();
  return {
    nom,
    emails,
    ...(c.phones?.length ? { telephones: c.phones.map(asPhone).filter(Boolean) } : {}),
    ...(c.organization || c.company ? { entreprise: c.organization || c.company } : {}),
    ...(c.other ? { collecte: true } : {}),   // address collected from past mails, not saved by hand
  };
}

// Every word of the query must appear in the name or an address, accents and case ignored.
export function matches(contact, query) {
  const hay = fold([contact.nom, ...contact.emails.map(e => e.email)].join(' '));
  return fold(query).split(/\s+/).filter(Boolean).every(w => hay.includes(w));
}

export function makeContacts(token) {
  let all = null;
  async function load() {
    if (all) return all;
    if (!token) throw new Error('aucun jeton Infomaniak (INFOMANIAK_CONTACTS_TOKEN, INFOMANIAK_TOKEN, ~/.config/alpesia/infomaniak.json ou credentials/infomaniak.json)');
    const errors = []; let denied = false;
    for (const url of SOURCES) {
      try {
        const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, accept: 'application/json' } });
        let data = null; try { data = JSON.parse(await r.text()); } catch (e) { data = null; }
        if (r.ok && data?.result === 'success') return (all = (data.data ?? []).map(shape).filter(c => c.nom || c.emails.length));
        if (r.status === 401 || r.status === 403) denied = true;
        errors.push(`${new URL(url).host} : ${r.status} ${data?.error?.description ?? data?.error?.code ?? ''}`.trim());
      } catch (e) { errors.push(`${new URL(url).host} : ${e.message}`); }
    }
    throw new Error(denied
      ? `carnet Infomaniak refusé à ce jeton (${errors.join(' ; ')}). Il faut un jeton avec le droit « contacts » (manager.infomaniak.com, Jetons API)`
      : `carnet Infomaniak injoignable (${errors.join(' ; ')}). Vérifier le réseau`);
  }
  return {
    async search(query, { max = 20 } = {}) {
      const found = (await load()).filter(c => matches(c, query));
      // saved contacts before collected ones, then the most written to
      found.sort((a, b) => (a.collecte ? 1 : 0) - (b.collecte ? 1 : 0) || (b.emails[0]?.ecrits ?? 0) - (a.emails[0]?.ecrits ?? 0));
      return { requete: query, total: found.length, contacts: found.slice(0, max) };
    },
    async count() { return (await load()).length; },
  };
}
