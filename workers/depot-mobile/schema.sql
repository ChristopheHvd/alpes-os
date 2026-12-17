-- Tasks sent from the phone (Alpes Reminder), waiting for AlpesOS to pick them up.
-- A row lives only until AlpesOS has filed it: the Mac deletes what it took.
CREATE TABLE IF NOT EXISTS taches (
  id TEXT PRIMARY KEY,          -- chosen by the phone, so a resend after a lost answer is a no-op
  texte TEXT NOT NULL,
  quand TEXT,                   -- local wall-clock 'YYYY-MM-DDTHH:MM', or NULL for "today"
  projet TEXT NOT NULL DEFAULT '',
  priorite TEXT NOT NULL DEFAULT '',  -- '', 'm' (important) or 'h' (urgent), as in the todo
  recue TEXT NOT NULL,          -- ISO time the Worker stored it
  prise_par TEXT,               -- read token name of the Mac that took it
  prise_a INTEGER               -- when (ms), the lease runs out 5 minutes later
);
