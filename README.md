# EduSmart AI — Multi-school SaaS (React + Supabase + Gemini)

A starter implementation for school-level academic analytics and teacher-reviewed learning support.

## Included
- React + Vite frontend
- Supabase email/password authentication
- Multi-tenant school membership model
- PostgreSQL schema and migration
- Row Level Security (RLS) on tenant data
- Supabase Edge Function calling Google Gemini securely
- Student/topic assessment score entry and learning-gap analysis
- School-scoped dashboard

## 1. Prerequisites
- Node.js 20+
- A Supabase project
- Supabase CLI (for migrations and Edge Functions)
- Google AI Studio Gemini API key

## 2. Install frontend
```bash
npm install
cp .env.example .env
# Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm run dev
```

Use the Supabase **publishable/anon key** in the browser. Never use `service_role` in React.

## 3. Apply database migration
Install/login to Supabase CLI, link your project, then:
```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
```
The migration is `supabase/migrations/202612100001_initial_schema.sql`.

## 4. Deploy Gemini Edge Function
```bash
supabase secrets set GEMINI_API_KEY=YOUR_GEMINI_API_KEY
supabase functions deploy analyse-learning
supabase functions deploy import-csv
```
The function uses Gemini server-side. The API key is not exposed to the browser. The function verifies the user's Supabase JWT and checks tenant access via RLS-backed queries.

The browser data API uses Axios with the signed-in Supabase access token as a Bearer token. CSV imports send `multipart/form-data` to the `import-csv` Edge Function; deploy that function before using uploads. The function accepts CSV files up to 5 MB with at most 1,000 rows and checks school membership and staff role before importing.

## 5. First-time school setup
1. Sign up through the app.
2. Create a school from the onboarding form. The creator becomes `school_admin`.
3. Add students and topics.
4. Add topic-level assessment scores.
5. Run AI analysis. Recommendations are suggestions for teacher review, not diagnoses or automated decisions.

## Multi-school security model
- `schools` is the tenant root.
- `school_members` maps authenticated users to schools and roles.
- Tenant-owned tables include `school_id`.
- RLS policies require membership in the same school.
- Admin/teacher write permissions are separated from read access.
- Do not share student-level data across schools.
- For production, add invitation workflows, audit logging, backups, rate limits, consent/retention policies, and a formal security review.

## Roles
- `school_admin`: manages school setup and members.
- `teacher`: manages students, topics, assessments and scores.
- `viewer`: read-only access to permitted school data.

## Important production notes
- This is a starter, not a certified production student-information system.
- Use fictional data for demos. For real children's data, establish a lawful basis, parental/guardian notices and consent where required, data minimisation, retention/deletion procedures, and access controls under applicable Indian law.
- RLS is essential but does not replace application-level validation and operational security.
- AI output is untrusted generated content. Teachers must review recommendations before use.
- The demo uses a simple topic-score heuristic to flag topics below 60%; thresholds should be configurable and pedagogically validated.
- The Edge Function uses the `gemini-3.8-flash` model. Confirm model availability for your Google AI Studio account before deployment.

## Structure
```
src/
  components/
  lib/
  App.jsx
supabase/
  migrations/
  functions/analyse-learning/
```
