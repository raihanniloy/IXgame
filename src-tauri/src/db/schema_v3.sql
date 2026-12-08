-- v3: which metadata source (steam | rawg) a game's info came from.
ALTER TABLE games ADD COLUMN meta_source TEXT;
UPDATE games SET meta_source = 'rawg' WHERE rawg_id IS NOT NULL;
