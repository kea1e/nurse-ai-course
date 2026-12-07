// Public browser settings only. Never put a service-role key or password here.
{
  const SUPABASE_URL = "https://xqxdwdvsgditqigtbdxu.supabase.co";
  window.CONFIG = Object.freeze({
    SUPABASE_URL,
    SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhxeGR3ZHZzZ2RpdHFpZ3RiZHh1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY2MDA4MjUsImV4cCI6MjExMjE3NjgyNX0.fvM1Bc_cDc89dUrxhOkJ8_jKaTTaTn2bZnqFXR3bk5I",
    CHAT_API_URL: SUPABASE_URL ? `${SUPABASE_URL.replace(/\/$/, '')}/functions/v1/assistant` : ""
  });
}
