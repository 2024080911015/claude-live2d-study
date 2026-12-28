export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  OPENAI_MODEL?: string;
  OPENAI_MODERATION_MODEL?: string;
  /** US-jurisdiction Durable Object relay for OpenAI calls (avoids HK egress 403). */
  LLM_RELAY?: DurableObjectNamespace;
  /** Persistent quota / spend / concurrency store. */
  QUOTA?: DurableObjectNamespace;
  QUOTA_KV?: KVNamespace;
  ALLOWED_ORIGINS?: string;
  BILI_TOY_JWKS_URL?: string;
  BILI_TOY_VERIFY_URL?: string;
  BILI_TOY_ISSUER?: string;
  BILI_TOY_AUDIENCE?: string;
  /** Local development only. Must stay unset/false in production. */
  ALLOW_DEV_BYPASS?: string;
  DAILY_USER_LIMIT?: string;
  DAILY_GLOBAL_LIMIT?: string;
  MAX_CONCURRENT_PER_USER?: string;
  MAX_CONCURRENT_GLOBAL?: string;
  MAX_TOTAL_SPEND_USD?: string;
  INPUT_COST_PER_1M_USD?: string;
  OUTPUT_COST_PER_1M_USD?: string;
  /** Optional comma/newline separated keywords, hot-added without a code change. */
  EXTRA_BLOCKED_KEYWORDS?: string;
}
