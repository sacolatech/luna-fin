-- Foto opcional da conta ou cartão (no lugar do ícone), já reduzida no navegador.
-- Guardada como data URL (image/webp, image/jpeg ou image/png em base64), até ~150 KB.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS image_data TEXT;
ALTER TABLE accounts DROP CONSTRAINT IF EXISTS ck_accounts_image_data;
ALTER TABLE accounts ADD CONSTRAINT ck_accounts_image_data CHECK (
  image_data IS NULL OR (length(image_data) <= 150000 AND image_data LIKE 'data:image/%'));
