// Public browser settings only. Never put a service-role key or password here.
{
  const SUPABASE_URL = "";
  window.CONFIG = Object.freeze({
    SUPABASE_URL,
    SUPABASE_ANON_KEY: "",
    CHAT_API_URL: SUPABASE_URL ? `${SUPABASE_URL.replace(/\/$/, '')}/functions/v1/assistant` : ""
  });
}
