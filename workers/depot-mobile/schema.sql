-- Tasks sent from the phone (Alpes Reminder), waiting for AlpesOS to pick them up.
-- A row lives until every Mac's AlpesOS has filed it (or 14 days).
CREATE TABLE IF NOT EXISTS taches (
  id TEXT PRIMARY KEY,          -- chosen by the phone, so a resend after a lost answer is a no-op
  texte TEXT NOT NULL,
  quand TEXT,                   -- local wall-clock 'YYYY-MM-DDTHH:MM', or NULL for "today"
  projet TEXT NOT NULL DEFAULT '',
  priorite TEXT NOT NULL DEFAULT '',  -- '', 'm' (important) or 'h' (urgent), as in the todo
  recue TEXT NOT NULL,          -- ISO time the Worker stored it
  acks TEXT NOT NULL DEFAULT ','  -- ',RELEVE_TOKEN,RELEVE_TOKEN_MINI,': the Macs that filed it
);
