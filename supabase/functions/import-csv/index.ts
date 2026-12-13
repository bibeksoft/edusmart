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
    const form = await req.formData();
    const file = form.get("file");
    const table = String(form.get("table") ?? "");
    const schoolId = String(form.get("school_id") ?? "");
    if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".csv")) return json({ error: "Upload a .csv file" }, 400);
    if (file.size > 5 * 1024 * 1024) return json({ error: "CSV must be 5 MB or smaller" }, 413);
    if (!schoolId || !["students", "subjects", "topics", "student_scores"].includes(table)) return json({ error: "Invalid school or import type" }, 400);

    const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } }, auth: { persistSession: false },
    });
    const { data: { user }, error: authError } = await client.auth.getUser();
    if (authError || !user) return json({ error: "Unauthorised" }, 401);
    const { data: membership } = await client.from("school_members").select("role").eq("school_id", schoolId).eq("user_id", user.id).maybeSingle();
    if (!membership) return json({ error: "No access to this school" }, 403);
    if (!["school_admin", "teacher"].includes(membership.role)) return json({ error: "Teacher/admin role required" }, 403);

    const records = parseCsv(await file.text());
    if (records.length > 1000) return json({ error: "CSV may contain at most 1,000 data rows" }, 413);
    let imported = 0;
    for (const { record, rowNumber } of records) {
      try {
        if (table === "students") {
          let classId: string | null = null;
          if (record.class_name?.trim()) {
            const className = record.class_name.trim();
            const section = record.section?.trim() || "A";
            let { data: classroom, error } = await client.from("classes").select("id").eq("school_id", schoolId).eq("name", className).eq("section", section).maybeSingle();
            if (error) throw error;
            if (!classroom) {
              const result = await client.from("classes").insert({ school_id: schoolId, name: className, section }).select("id").single();
              if (result.error) throw result.error;
              classroom = result.data;
            }
            classId = classroom.id;
          }
          const result = await client.from("students").insert({ school_id: schoolId, full_name: required(record, "full_name", rowNumber), admission_no: record.admission_no || null, class_id: classId, date_of_birth: record.date_of_birth || null });
          if (result.error) throw result.error;
        } else if (table === "subjects") {
          // Reuse an existing school subject so repeated CSV imports are safe.
          await getOrCreateSubject(client, schoolId, required(record, "name", rowNumber));
        } else if (table === "topics") {
          const subject = await getOrCreateSubject(client, schoolId, required(record, "subject_name", rowNumber));
          const result = await client.from("topics").insert({ school_id: schoolId, subject_id: subject.id, name: required(record, "name", rowNumber), grade_level: record.grade_level || null });
          if (result.error) throw result.error;
        } else {
          const admissionNo = record.student_admission_no?.trim();
          const studentName = record.student_name?.trim();
          if (!admissionNo && !studentName) throw new Error(`Row ${rowNumber}: provide student_admission_no or student_name.`);
          let query = client.from("students").select("id").eq("school_id", schoolId);
          query = admissionNo ? query.eq("admission_no", admissionNo) : query.eq("full_name", studentName);
          const { data: student, error } = await query.maybeSingle();
          if (error) throw error;
          if (!student) throw new Error(`Row ${rowNumber}: student was not found in this school.`);
          const subject = await getOrCreateSubject(client, schoolId, required(record, "subject_name", rowNumber));
          const { data: topic, error: topicError } = await client.from("topics").select("id").eq("school_id", schoolId).eq("subject_id", subject.id).eq("name", required(record, "topic_name", rowNumber)).maybeSingle();
          if (topicError) throw topicError;
          if (!topic) throw new Error(`Row ${rowNumber}: topic was not found for that subject.`);
          const marks = Number(required(record, "marks_obtained", rowNumber));
          const maxMarks = Number(required(record, "max_marks", rowNumber));
          const result = await client.from("student_scores").insert({ school_id: schoolId, student_id: student.id, topic_id: topic.id, marks_obtained: marks, max_marks: maxMarks, assessment_label: record.assessment_label?.trim() || "CSV import" });
          if (result.error) throw result.error;
        }
        imported += 1;
      } catch (error) {
        return json({ error: `Imported ${imported} of ${records.length} rows. ${error instanceof Error ? error.message : "Invalid row"}` }, 400);
      }
    }
    return json({ imported, total: records.length });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected server error" }, 500);
  }
});

async function getOrCreateSubject(client: any, schoolId: string, name: string) {
  let { data, error } = await client.from("subjects").select("id").eq("school_id", schoolId).eq("name", name).maybeSingle();
  if (error) throw error;
  if (!data) {
    const result = await client.from("subjects").insert({ school_id: schoolId, name }).select("id").single();
    if (result.error) throw result.error;
    data = result.data;
  }
  return data;
}

function required(record: Record<string, string>, key: string, rowNumber: number) {
  const value = record[key]?.trim();
  if (!value) throw new Error(`Row ${rowNumber}: ${key} is required.`);
  return value;
}

function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [], value = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted && char === '"' && text[i + 1] === '"') { value += '"'; i++; }
    else if (char === '"') quoted = !quoted;
    else if (char === "," && !quoted) { row.push(value.trim()); value = ""; }
    else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[i + 1] === "\n") i++;
      row.push(value.trim()); if (row.some((cell) => cell)) rows.push(row);
      row = []; value = "";
    } else value += char;
  }
  if (quoted) throw new Error("CSV contains an unclosed quoted field.");
  row.push(value.trim()); if (row.some((cell) => cell)) rows.push(row);
  if (rows.length < 2) throw new Error("CSV needs a header and at least one data row.");
  const headers = rows.shift()!.map((header) => header.replace(/^\uFEFF/, "").trim().toLowerCase());
  if (headers.some((header) => !header)) throw new Error("CSV headers cannot be empty.");
  return rows.map((cells, index) => ({ rowNumber: index + 2, record: Object.fromEntries(headers.map((header, column) => [header, cells[column] ?? ""])) }));
}

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
