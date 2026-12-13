import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing authorization" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    });
    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) return json({ error: "Unauthorised" }, 401);

    const body = await req.json();
    const { school_id, student_id, student_name, topic_summary } = body ?? {};
    if (!school_id || !student_id || !Array.isArray(topic_summary) || topic_summary.length > 30) {
      return json({ error: "Invalid request" }, 400);
    }

    // RLS on this membership query verifies that the caller belongs to this school.
    const { data: membership, error: memberError } = await userClient
      .from("school_members").select("role").eq("school_id", school_id).eq("user_id", user.id).maybeSingle();
    if (memberError || !membership) return json({ error: "No access to this school" }, 403);
    if (!["school_admin", "teacher"].includes(membership.role)) return json({ error: "Teacher/admin role required" }, 403);

    const { data: student, error: studentError } = await userClient
      .from("students").select("id,full_name").eq("id", student_id).eq("school_id", school_id).maybeSingle();
    if (studentError || !student) return json({ error: "Student not found in this school" }, 404);

    const apiKey = Deno.env.get("GEMINI_API_KEY") || Deno.env.get("bibeksoft");
    if (!apiKey) return json({ error: "Gemini API key is not configured. Add a Supabase Edge Function secret named GEMINI_API_KEY or bibeksoft." }, 500);

    // Minimise personal data sent to the model: use topic-level scores only, not names.
    const safeSummary = topic_summary.map((t: any) => ({
      topic: String(t.topic ?? "").slice(0, 100),
      subject: String(t.subject ?? "").slice(0, 60),
      percentage: Math.max(0, Math.min(100, Number(t.percentage) || 0)),
      attempts: Math.max(0, Math.min(50, Number(t.attempts) || 0)),
      status: String(t.status ?? "").slice(0, 40),
    }));
    const prompt = `You are an educational support assistant for a primary-school teacher. Review this topic-level performance summary for a young learner: ${JSON.stringify(safeSummary)}.
Return concise, age-appropriate teacher-facing recommendations. Identify patterns cautiously; do not diagnose, label intelligence, infer disability, or make high-stakes decisions. Suggest 2-3 practical activities and one way to reassess. Explain that the teacher must verify the need. Do not ask for or invent personal details.`;

    const model = "gemini-3.8-flash";
    const geminiRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.3, maxOutputTokens: 700 } }),
    });
    const gemini = await geminiRes.json();
    if (!geminiRes.ok) return json({ error: "Gemini request failed", details: gemini.error?.message ?? "Provider error" }, 502);
    const recommendation = gemini.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("\n").trim();
    if (!recommendation) return json({ error: "Gemini returned no recommendation" }, 502);

    // Persist output using the caller's RLS permissions. Only store topic recommendations.
    const firstTopic = safeSummary[0];
    if (firstTopic) {
      const { data: topic } = await userClient.from("topics").select("id").eq("school_id", school_id).ilike("name", firstTopic.topic).limit(1).maybeSingle();
      if (topic) {
        await userClient.from("recommendations").insert({
          school_id, student_id, topic_id: topic.id, provider: "gemini",
          recommendation, teacher_reviewed: false,
        });
      }
    }
    return json({ recommendation, provider: "gemini", model, teacher_review_required: true }, 200);
  } catch (_err) {
    return json({ error: "Unexpected server error" }, 500);
  }
});

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
