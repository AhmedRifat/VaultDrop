-- Additive migration for databases that already applied 001_storage.sql before frontend metadata was introduced.
ALTER TABLE share_files ADD COLUMN IF NOT EXISTS file_name text;
ALTER TABLE share_files ADD COLUMN IF NOT EXISTS content_type text NOT NULL DEFAULT 'application/octet-stream';
ALTER TABLE share_files ADD COLUMN IF NOT EXISTS manifest_jsonb jsonb;
ALTER TABLE upload_sessions ADD COLUMN IF NOT EXISTS parts_jsonb jsonb NOT NULL DEFAULT '[]';
