export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  OPENAI_MODEL?: string;
  /** US-jurisdiction Durable Object relay for OpenAI calls (avoids HK egress 403). */
  LLM_RELAY?: DurableObjectNamespace;
}
