-- The connect screens saved a 15 second limit that cut off slow free models; use the schema default.
UPDATE "provider_connections" SET "timeoutMs" = 60000 WHERE "timeoutMs" = 15000;
