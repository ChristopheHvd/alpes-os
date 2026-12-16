// Invoices to prepare: a line of brain/finance still expected (a_encaisser), with no
// invoice ref, whose work ended (fin) on or before today. Read from the notes alone,
// without a model, so a finished training is never missed because a review phrased
// things otherwise. Each one becomes a review proposition an agent can take: find out
// whether an invoice already went out, generate it with the devis skill, draft the
// mail — never send it.
const fr = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const short = (s, max) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };

// notes: listFinance() output, each with its client slug resolved (clientOf)
// opts.depuis: how many days back a past end still counts (older ones are the finance
// check's business: an invoice sent long ago whose ref was never written down)
export function aFacturer(notes, today, { depuis = 45 } = {}) {
  const floor = new Date(Date.parse(`${today}T12:00:00Z`) - depuis * 864e5).toISOString().slice(0, 10);
  const out = [];
  for (const n of notes) {
    n.echeances.forEach((e, index) => {
      if (e.statut !== 'a_encaisser' || e.ref || !e.fin || e.fin > today || e.fin < floor) return;
      out.push({ note: n.slug, noteId: n.id, client: n.client, titre: n.title, index, ...e });
    });
  }
  return out.sort((a, b) => a.fin.localeCompare(b.fin));
}

// the review proposition for one line; `ref` keeps it unique: dismissed, it stays
// dismissed, launched, it is not proposed again
export function propositionFacture(f, clientTitre = f.client) {
  return {
    source: 'revue',
    ref: `facture:${f.note}:${f.index}:${f.fin}`,
    title: short(`Préparer la facture : ${f.libelle}`, 120),
    project: clientTitre,
    why: short(`Prestation terminée le ${fr(f.fin)}, pas encore facturée`, 160),
    objectif: 'Facture PDF prête dans kDrive et brouillon de mail au payeur, rien envoyé.',
    etapes: [
      `Vérifier qu'aucune facture n'est déjà partie (factures kDrive, mails envoyés, ${f.noteId}) ; si oui, s'arrêter et donner son numéro.`,
      `Relire ${f.noteId} et la fiche client : qui est facturé, montant ${f.montant} €, dates, délai de paiement ; au moindre doute sur le payeur ou le montant, s'arrêter et demander.`,
      'Générer la facture avec la skill devis (numéro FAC suivant, sur cette machine seulement).',
      'Préparer le brouillon de mail au payeur avec la facture en pièce jointe (scripts/boite.js mail brouillon), sans l\'envoyer.',
    ],
    refs: f.client ? [{ type: 'client', id: f.client, label: clientTitre }] : [],
  };
}
