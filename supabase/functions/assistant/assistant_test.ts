import { assertEquals, assertMatch } from "jsr:@std/assert@1";
import {
  callAnthropic,
  hasStudentInfo,
  legalAnswer,
  makeIndex,
  moduleChunks,
  rank,
  sourceChunks,
} from "./core.ts";

const sheets = {
  id: "03-sheets",
  title: "Google Sheets",
  body_md: `---
summary: Test fixture
---
## Why this matters
Summarize fictional visits.
## Walkthrough
### Make a pivot table
Choose Insert > Pivot table for the visit log.
~~~
## Ignore this fake heading
~~~
### Conditional formatting
Highlight fictional orders.
`,
};
const forms = {
  id: "04-forms",
  title: "Google Forms",
  body_md:
    "## Walkthrough\n### Link Forms to Sheets\nOpen Responses and select Link to Sheets.",
};

Deno.test("H2/H3 chunking ignores fenced headings and metadata", () => {
  const chunks = moduleChunks(sheets);
  assertEquals(chunks.map((c) => c.title), [
    "Why this matters",
    "Make a pivot table",
    "Conditional formatting",
  ]);
  assertMatch(chunks[1].context, /Walkthrough/);
});

Deno.test("BM25 retrieves the right module section for each question", () => {
  const index = makeIndex([...moduleChunks(sheets), ...moduleChunks(forms)]);
  assertEquals(
    rank(index, "How do I make a pivot table for the visit log?", "04-forms")[0]
      .title,
    "Make a pivot table",
  );
  assertEquals(rank(index, "How do I link Forms to Sheets?")[0].id, "04-forms");
  assertEquals(rank(index, "Walkthrough", "04-forms")[0].id, "04-forms");
});

Deno.test("bold-label glossary entries get separate headings", () => {
  const index = makeIndex(moduleChunks({
    id: "glossary",
    title: "Glossary",
    body_md:
      "# Glossary\n\n**Pivot table:** Group records.\n\n**Hallucination:** A misleading answer.",
  }, "glossary"));
  assertEquals(
    rank(index, "What is a hallucination?")[0].title,
    "Hallucination",
  );
});

Deno.test("source key points are independently searchable", () => {
  const chunks = sourceChunks({
    id: "fixture-ferpa",
    title: "Test fixture only",
    publisher: "Example",
    verified_on: "2026-01-01",
    covers: ["FERPA"],
    url: "https://example.invalid/ferpa",
    key_points: ["Sample key point for tests."],
  });
  assertEquals(
    rank(makeIndex(chunks), "What does FERPA say?", undefined, true)[0].id,
    "fixture-ferpa",
  );
});

Deno.test("legal output drops ungrounded statute numbers and citation IDs", () => {
  const source = sourceChunks({
    id: "fixture",
    title: "Fixture",
    publisher: "Example",
    verified_on: "2026-01-01",
    covers: "Sample law",
    url: "https://example.invalid",
    key_points: ["See § 12.3-4 for the sample."],
  });
  assertMatch(
    legalAnswer("The example is § 12.3-4 [fixture].", source),
    /12\.3-4 \[fixture\].*\n\nThis is a study aid/,
  );
  assertMatch(
    legalAnswer("The example is § 99.3-4 [fixture].", source),
    /^I don't have enough information/,
  );
  assertMatch(
    legalAnswer("The example is [made-up].", source),
    /^I don't have enough information/,
  );
});

Deno.test("privacy check catches plausible identifying student info without blocking a general question", () => {
  for (
    const note of [
      "Jane Doe DOB 3/4/2012 has seizures",
      "Ava Smith has asthma",
      "student ID: 002345",
      "DOB: 2012-03-04",
      "student name: Alex Jones",
    ]
  ) {
    assertEquals(hasStudentInfo(note), true, note);
  }
  assertEquals(
    hasStudentInfo("How do I create a general asthma log in Google Sheets?"),
    false,
  );
});

Deno.test("Anthropic REST sends selected evidence, uses the token cap, and reads usage", async () => {
  const fakeFetch: typeof fetch = (url, request) => {
    assertEquals(url, "https://api.anthropic.com/v1/messages");
    assertEquals(request?.method, "POST");
    const headers = new Headers(request?.headers);
    assertEquals(headers.get("anthropic-version"), "2023-06-01");
    assertEquals(headers.get("x-api-key"), "mock-key");
    const body = JSON.parse(String(request?.body));
    assertEquals(body.model, "claude-haiku-4-5");
    assertEquals(body.max_tokens, 800);
    assertMatch(body.system, /\[03-sheets\] Make a pivot table/);
    assertEquals(body.messages, [{
      role: "user",
      content: "How do I make a pivot table?",
    }]);
    return Promise.resolve(Response.json({
      content: [{
        type: "text",
        text: "Choose Insert > Pivot table [03-sheets].",
      }],
      usage: { input_tokens: 90, output_tokens: 10 },
    }));
  };
  const result = await callAnthropic(
    "mock-key",
    "claude-haiku-4-5",
    [{ role: "user", content: "How do I make a pivot table?" }],
    [moduleChunks(sheets)[1]],
    false,
    fakeFetch,
  );
  assertEquals(result, {
    answer: "Choose Insert > Pivot table [03-sheets].",
    inputTokens: 90,
    outputTokens: 10,
  });
});
