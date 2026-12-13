import axios from 'axios';
import { supabase, supabaseAnonKey, supabaseUrl } from './supabase';

const http = axios.create({ baseURL: `${supabaseUrl}/rest/v1` });

async function authHeaders() {
  if (!supabase) throw new Error('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env, then restart Vite.');
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const token = data.session?.access_token;
  if (!token) throw new Error('Sign in before using this API.');
  return { apikey: supabaseAnonKey, Authorization: `Bearer ${token}` };
}

async function request(method, path, data, config = {}) {
  const headers = { ...(await authHeaders()), ...config.headers };
  const response = await http.request({ method, url: path, data, ...config, headers });
  return response.data;
}

export const authApi = {
  getSession: () => supabase.auth.getSession(),
  onAuthStateChange: (callback) => supabase.auth.onAuthStateChange(callback),
  signIn: (credentials) => supabase.auth.signInWithPassword(credentials),
  signUp: (credentials) => supabase.auth.signUp(credentials),
  signOut: () => supabase.auth.signOut()
};

export async function listSchools() {
  return request('get', 'school_members', null, { params: { select: 'school_id,role,schools(id,name)', order: 'created_at.asc' } });
}

export async function createSchool(name) {
  const id = await request('post', 'rpc/create_school', { p_name: name });
  const rows = await request('get', 'schools', null, { params: { select: '*', id: `eq.${id}`, limit: 1 } });
  if (!rows.length) throw new Error('School was created, but could not be loaded.');
  return rows[0];
}

export async function getSchoolData(schoolId) {
  const [students, scores, topics] = await Promise.all([
    request('get', 'students', null, { params: { select: 'id,full_name,admission_no,class_id,classes(name,section)', school_id: `eq.${schoolId}`, is_active: 'eq.true', order: 'full_name.asc' } }),
    request('get', 'student_scores', null, { params: { select: 'id,student_id,topic_id,marks_obtained,max_marks,students(full_name),topics(name,subjects(name))', school_id: `eq.${schoolId}` } }),
    request('get', 'topics', null, { params: { select: 'id,name,subjects(name)', school_id: `eq.${schoolId}`, order: 'name.asc' } })
  ]);
  return { students, scores, topics };
}

export async function addStudent({ schoolId, className, section, fullName }) {
  const params = { select: 'id', school_id: `eq.${schoolId}`, name: `eq.${className}`, section: `eq.${section}`, limit: 1 };
  let classes = await request('get', 'classes', null, { params });
  if (!classes.length) classes = await request('post', 'classes?select=id', { school_id: schoolId, name: className, section }, { headers: { Prefer: 'return=representation' } });
  await request('post', 'students', { school_id: schoolId, class_id: classes[0].id, full_name: fullName });
}

async function getOrCreateSubject(schoolId, name) {
  const subjects = await request('get', 'subjects', null, { params: { select: 'id', school_id: `eq.${schoolId}`, name: `eq.${name}`, limit: 1 } });
  if (subjects.length) return subjects[0];
  const rows = await request('post', 'subjects?select=id', { school_id: schoolId, name }, { headers: { Prefer: 'return=representation' } });
  return rows[0];
}

export async function addTopic({ schoolId, subjectName, topicName, gradeLevel }) {
  const subject = await getOrCreateSubject(schoolId, subjectName);
  await request('post', 'topics', { school_id: schoolId, subject_id: subject.id, name: topicName, grade_level: gradeLevel });
}

export async function addScore({ schoolId, studentId, topicId, marks, maxMarks }) {
  await request('post', 'student_scores', {
    school_id: schoolId, student_id: studentId, topic_id: topicId,
    marks_obtained: marks, max_marks: maxMarks, assessment_label: 'Class assessment'
  });
}

export function analyseLearning(payload) {
  return authHeaders().then((headers) => axios.post(`${supabaseUrl}/functions/v1/analyse-learning`, payload, { headers }));
}

export function importCsv({ formData }) {
  return authHeaders().then((headers) => axios.post(`${supabaseUrl}/functions/v1/import-csv`, formData, { headers }));
}
