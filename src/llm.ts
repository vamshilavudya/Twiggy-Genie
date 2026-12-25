// Gemini and Groq both speak the OpenAI chat format, so one small client covers both.
export type Msg = { role: string; content: string | null; tool_calls?: any[]; tool_call_id?: string };
export type LLM = (messages: Msg[], tools: object[]) => Promise<Msg>;

export const usage = { calls: 0, input: 0, output: 0 };

export const llm: LLM = async (messages, tools) => {
  const groq = !process.env.GEMINI_API_KEY;
  const key = process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY;
  if (!key) throw new Error("Set GEMINI_API_KEY or GROQ_API_KEY in .env");
  const url = groq ? "https://api.groq.com/openai/v1" : "https://generativelanguage.googleapis.com/v1beta/openai";
  const request = () => fetch(`${url}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: process.env.LLM_MODEL || (groq ? "openai/gpt-oss-120b" : "gemini-3.1-flash-lite"), messages, tools }),
    signal: AbortSignal.timeout(60_000),
  });
  let res = await request();
  for (let attempt = 1; attempt <= 3 && (res.status === 429 || res.status >= 500); attempt++) {
    await new Promise((done) => setTimeout(done, 10_000 * 2 ** (attempt - 1))); // back off on rate limits
    res = await request();
  }
  if (!res.ok) throw new Error(`Model request failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  usage.calls++;
  usage.input += data.usage?.prompt_tokens ?? 0;
  usage.output += data.usage?.completion_tokens ?? 0;
  const { content, tool_calls } = data.choices[0].message;
  return { role: "assistant", content: content ?? null, ...(tool_calls ? { tool_calls } : {}) };
};
