// Run by scripts/service/start.sh before the server: see lib/maj.js
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mettreAJour } from '../lib/maj.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const st = mettreAJour({ root });
console.log(`mise à jour : ${st.ok ? '' : `échec (${st.etape}) `}${st.message ?? ''}`);
