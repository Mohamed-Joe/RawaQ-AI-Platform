-- The Mistral preset pointed at a path that does not exist (/openai/v1 answers 404).
UPDATE "provider_connections" SET "baseUrl" = 'https://api.mistral.ai/v1' WHERE "baseUrl" = 'https://api.mistral.ai/openai/v1';
