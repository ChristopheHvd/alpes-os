-- Every Mac gets every task: per-Mac acknowledgements replace the lease of migration 2
-- (its prise_par / prise_a columns stay, unused).
ALTER TABLE taches ADD COLUMN acks TEXT NOT NULL DEFAULT ',';
