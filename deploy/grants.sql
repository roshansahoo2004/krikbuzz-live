-- Idempotent, Compose-only. Run as the release owner after migrations.
GRANT SELECT, INSERT ON "User", "ChatMessage", "Ball" TO krikbuzz_api;
GRANT UPDATE (commentary, deferred) ON "Ball" TO krikbuzz_api;
GRANT SELECT, INSERT, UPDATE ON "Match", "MatchCycle", "Innings", "AiJob", "Prediction" TO krikbuzz_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON "PushDevice" TO krikbuzz_api;
GRANT USAGE, SELECT ON SEQUENCE "ChatMessage_id_seq" TO krikbuzz_api;
