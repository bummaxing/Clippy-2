// Handles POST /api/highlights (Groq scoring). Everything else is served
// as static files from ./public by Cloudflare's asset handling.
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname !== "/api/highlights") {
      return env.ASSETS.fetch(request);
    }
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    if (!env.GROQ_API_KEY) return json({ error: "GROQ_API_KEY is not set" }, 500);

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }

    const clips = (Array.isArray(body.clips) ? body.clips : []).slice(0, 60).map((c) => ({
      id: Number(c.id),
      start: Number(c.start),
      end: Number(c.end),
      transcript: String(c.transcript || "").slice(0, 1500),
      signal: Number(c.signal) || 0,
    }));
    if (!clips.length) return json({ results: [] });

    const system =
      "You rate candidate moments from a gameplay/stream video for short-form vertical clips. " +
      "For each clip, judge from the transcript (and the numeric signal, which measures audio/visual excitement) " +
      "how likely it is to be a funny, exciting, surprising or highly shareable moment. " +
      'Reply with ONLY JSON: {"results":[{"id":number,"score":0-100,"type":"2-3 word label","reason":"under 120 characters"}]}. ' +
      "Include every clip id exactly once.";

    let res;
    try {
      res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${env.GROQ_API_KEY}`,
        },
        body: JSON.stringify({
          model: env.GROQ_MODEL || "llama-3.3-70b-versatile",
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: system },
            { role: "user", content: JSON.stringify({ clips }) },
          ],
        }),
      });
    } catch {
      return json({ error: "Could not reach Groq" }, 502);
    }

    if (!res.ok) return json({ error: `Groq error ${res.status}` }, 502);

    try {
      const data = await res.json();
      const parsed = JSON.parse(data.choices[0].message.content);
      const results = (Array.isArray(parsed.results) ? parsed.results : []).map((r) => ({
        id: Number(r.id),
        score: Math.max(0, Math.min(100, Number(r.score) || 0)),
        type: String(r.type || "").slice(0, 40),
        reason: String(r.reason || "").slice(0, 160),
      }));
      return json({ results });
    } catch {
      return json({ error: "Bad response from Groq" }, 502);
    }
  },
};
