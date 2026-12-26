-- Official Postgres entrypoint runs this once on a fresh production volume.
-- The release role owns the schema. The API only needs DML and sequences.
\getenv password API_DB_PASSWORD
CREATE ROLE krikbuzz_api LOGIN PASSWORD :'password';
GRANT CONNECT ON DATABASE krikbuzz TO krikbuzz_api;
GRANT USAGE ON SCHEMA public TO krikbuzz_api;
-- Grant specific runtime privileges only after successful migrations.
