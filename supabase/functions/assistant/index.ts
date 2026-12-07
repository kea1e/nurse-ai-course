import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import {
  ABSTAIN,
  callAnthropic,
  citations,
  DISCLAIMER,
  hasStudentInfo,
  ID,
  LEGAL,
  legalAnswer,
  makeIndex,
  type Message,
  type Module,
  moduleChunks,
  PRIVACY,
  rank,
  type Source,
  sourceChunks,
} from "./core.ts";

const CONTENT_TTL = 10 * 60 * 1000;
let cached:
  | { index: ReturnType<typeof makeIndex>; expires: number }
  | undefined;
let refreshing: Promise<ReturnType<typeof makeIndex>> | undefined;
const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const options = {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
};
const auth = supabaseUrl && anonKey
  ? createClient(supabaseUrl, anonKey, options)
  : null;
const service = supabaseUrl && serviceKey
  ? createClient(supabaseUrl, serviceKey, options)
  : null;

async function rows(
  db: SupabaseClient,
  table: string,
  select: string,
  optional = false,
) {
  const rows: unknown[] = [], size = 100;
  for (let start = 0;; start += size) {
    const { data, error } = await db.from(table).select(select).order("id")
      .range(start, start + size - 1);
    if (error) {
      if (optional && (error.code === "42P01" || error.code === "PGRST205")) {
        return [];
      }
      throw new Error("Course query failed");
    }
    rows.push(...data);
    if (data.length < size) return rows;
  }
}

async function content(db: SupabaseClient) {
  if (cached && Date.now() < cached.expires) return cached.index;
  refreshing ??= (async () => {
    try {
      const [modules, sources, glossary] = await Promise.all([
        rows(db, "modules", "id,title,body_md") as Promise<Module[]>,
        rows(
          db,
          "sources",
          "id,title,publisher,verified_on,covers,url,key_points",
          true,
        ) as Promise<Source[]>,
        rows(db, "course_pages", "id,body_md", true) as Promise<
          Omit<Module, "title">[]
        >,
      ]);
      const index = makeIndex([
        ...modules.flatMap((row) => moduleChunks(row)),
        ...sources.flatMap(sourceChunks),
        ...glossary.filter((row) => row.id === "glossary").flatMap((row) =>
          moduleChunks({ ...row, title: "Glossary" }, "glossary")
        ),
      ]);
      cached = { index, expires: Date.now() + CONTENT_TTL };
      return index;
    } catch {
      if (!cached) throw new Error("Course content unavailable");
      console.warn("assistant_course_refresh_failed_using_cached_index");
      cached.expires = Date.now() + 30_000;
      return cached.index;
    } finally {
      refreshing = undefined;
    }
  })();
  return await refreshing;
}

class BadInput extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function chatBody(
  req: Request,
): Promise<{ messages: Message[]; active?: string }> {
  if (Number(req.headers.get("content-length")) > 65536) {
    throw new BadInput(413, "Chat input is too large.");
  }
  const reader = req.body?.getReader();
  if (!reader) throw new BadInput(422, "Send a JSON chat request.");
  const text = new TextDecoder("utf-8", { fatal: true });
  let raw = "", bytes = 0, body: Record<string, unknown>;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 65536) {
        await reader.cancel().catch(() => undefined);
        throw new BadInput(413, "Chat input is too large.");
      }
      raw += text.decode(value, { stream: true });
    }
    body = JSON.parse(raw + text.decode());
    if (!body || typeof body !== "object") throw new Error();
  } catch (error) {
    if (error instanceof BadInput) throw error;
    throw new BadInput(422, "Send a JSON chat request.");
  } finally {
    reader.releaseLock();
  }
  if (
    !Array.isArray(body.messages) || !body.messages.length ||
    body.messages.length > 64 ||
    (body.module_id != null &&
      (typeof body.module_id !== "string" || !ID.test(body.module_id)))
  ) {
    throw new BadInput(
      422,
      "Send 1 to 64 chat messages and an optional module ID.",
    );
  }
  const messages: Message[] = [];
  let total = 0;
  for (const item of body.messages) {
    if (
      !item || (item.role !== "user" && item.role !== "assistant") ||
      typeof item.content !== "string" || !item.content.trim()
    ) {
      throw new BadInput(
        422,
        "Only nonempty user and assistant messages are allowed.",
      );
    }
    total += [...item.content].length;
    if (total > 4000) {
      throw new BadInput(
        413,
        "Keep the chat input, including history, within 4,000 characters.",
      );
    }
    messages.push({ role: item.role, content: item.content });
  }
  if (messages[0].role !== "user" || messages.at(-1)?.role !== "user") {
    throw new BadInput(422, "Start and finish with a user message.");
  }
  return {
    messages,
    active: typeof body.module_id === "string" ? body.module_id : undefined,
  };
}

function cors(req: Request) {
  const headers = new Headers({ vary: "Origin", "cache-control": "no-store" });
  const origin = req.headers.get("origin") ?? "";
  if (
    origin === "https://kea1e.github.io" ||
    /^http:\/\/localhost(?::\d{1,5})?$/.test(origin)
  ) {
    headers.set("access-control-allow-origin", origin);
    headers.set("access-control-allow-methods", "POST, OPTIONS");
    headers.set(
      "access-control-allow-headers",
      "authorization, apikey, content-type, x-client-info",
    );
    headers.set("access-control-max-age", "600");
  }
  return headers;
}

async function updateUsage(
  db: SupabaseClient,
  userId: string,
  createdAt: string,
  input: number | null,
  output: number | null,
) {
  try {
    const { error } = await db.from("assistant_usage").update({
      input_tokens: input,
      output_tokens: output,
    })
      .eq("user_id", userId).eq("created_at", createdAt);
    if (error) console.warn("assistant_usage_update_failed");
  } catch {
    console.warn("assistant_usage_update_failed");
  }
}

async function logUsage(
  userId: string,
  start: number,
  status: string,
  input: number | null,
  output: number | null,
) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(userId),
  );
  const userHash = [...new Uint8Array(bytes).slice(0, 8)].map((b) =>
    b.toString(16).padStart(2, "0")
  ).join("");
  console.info(
    JSON.stringify({
      event: "assistant_chat",
      user_hash: userHash,
      status,
      input_tokens: input,
      output_tokens: output,
      latency_ms: Math.round(performance.now() - start),
    }),
  );
}

export async function handle(req: Request): Promise<Response> {
  const start = performance.now(), headers = cors(req);
  const json = (status: number, data: object) =>
    Response.json(data, { status, headers });
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }
  if (req.method !== "POST") {
    headers.set("allow", "POST, OPTIONS");
    return json(405, { error: "Method not allowed." });
  }
  const token = /^Bearer ([\w.-]{1,8192})$/i.exec(
    req.headers.get("authorization") ?? "",
  )?.[1];
  let userId: string | undefined;
  if (token && auth) {
    try {
      const { data, error } = await auth.auth.getUser(token);
      if (!error) userId = data.user?.id;
    } catch { /* Auth failures are returned as 401. */ }
  }
  if (!userId) {
    headers.set("www-authenticate", "Bearer");
    return json(401, { error: "A valid sign-in is required." });
  }
  let body;
  try {
    body = await chatBody(req);
  } catch (error) {
    if (error instanceof BadInput) {
      return json(error.status, { error: error.message });
    }
    return json(422, { error: "Send a JSON chat request." });
  }
  if (!service) return json(503, { error: "Assistant not configured." });
  let reserved: string | null;
  try {
    const { data, error } = await service.rpc("reserve_assistant_usage", {
      p_user_id: userId,
    });
    if (error) throw new Error();
    reserved = data;
  } catch {
    console.warn("assistant_quota_unavailable");
    return json(503, { error: "Assistant usage is temporarily unavailable." });
  }
  if (!reserved) {
    return json(429, {
      error: "Chat rate limit reached. Please try again later.",
    });
  }
  let input: number | null = 0, output: number | null = 0, status = "ok";
  try {
    // Check the whole transcript, including client-supplied assistant turns, before retrieving or calling Anthropic.
    if (body.messages.some(({ content }) => hasStudentInfo(content))) {
      status = "privacy_block";
      return json(200, {
        answer: PRIVACY,
        citations: [],
        privacy_blocked: true,
      });
    }
    const key = Deno.env.get("ANTHROPIC_API_KEY")?.trim();
    if (!key) {
      status = "not_configured";
      return json(503, { error: "Assistant not configured." });
    }
    const model = Deno.env.get("LLM_MODEL")?.trim() || "claude-haiku-4-5";
    const userTurns = body.messages.filter(({ role }) => role === "user");
    const question = userTurns.at(-1)!.content;
    const legal = userTurns.some(({ content }) => LEGAL.test(content));
    const previous = userTurns.at(-2)?.content;
    const query = previous && question.split(/\s+/).length < 8
      ? `${question}\n${previous}`
      : question;
    let chunks;
    try {
      chunks = rank(await content(service), query, body.active, legal);
    } catch {
      status = "content_unavailable";
      return json(503, { error: "Course content is temporarily unavailable." });
    }
    if (legal && !chunks.length) {
      return json(200, {
        answer: `${ABSTAIN}\n\n${DISCLAIMER}`,
        citations: [],
      });
    }
    input = output = null;
    const completion = await callAnthropic(
      key,
      model,
      body.messages,
      chunks,
      legal,
    );
    input = completion.inputTokens;
    output = completion.outputTokens;
    const answer = legal
      ? legalAnswer(completion.answer, chunks)
      : completion.answer;
    return json(200, { answer, citations: citations(answer, chunks) });
  } catch {
    status = "upstream_error";
    return json(502, {
      error: "The chat provider is temporarily unavailable.",
    });
  } finally {
    await updateUsage(service, userId, reserved, input, output);
    await logUsage(userId, start, status, input, output);
  }
}

Deno.serve(handle);
