import React, { useEffect, useMemo, useState } from 'react';
import { isSupabaseConfigured } from './lib/supabase';
import { addScore as addScoreApi, addStudent as addStudentApi, addTopic as addTopicApi, analyseLearning, authApi, createSchool as createSchoolApi, getSchoolData, importCsv, listSchools } from './lib/api';
import { summarizeScores, makeFallbackRecommendation } from './lib/analytics';
import { BookOpen, Brain, Building2, ChartNoAxesCombined, LogOut, Plus, RefreshCw, School, ShieldCheck, Users } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';

const demoScores = [
  { id:'1', student_id:'s1', topic_id:'t1', marks_obtained:4, max_marks:10, students:{full_name:'Aarav Das'}, topics:{name:'Subtraction', subjects:{name:'Mathematics'}} },
  { id:'2', student_id:'s1', topic_id:'t2', marks_obtained:9, max_marks:10, students:{full_name:'Aarav Das'}, topics:{name:'Addition', subjects:{name:'Mathematics'}} },
  { id:'3', student_id:'s2', topic_id:'t1', marks_obtained:5, max_marks:10, students:{full_name:'Mira Sahu'}, topics:{name:'Subtraction', subjects:{name:'Mathematics'}} },
  { id:'4', student_id:'s2', topic_id:'t2', marks_obtained:8, max_marks:10, students:{full_name:'Mira Sahu'}, topics:{name:'Addition', subjects:{name:'Mathematics'}} }
];

export default function App() {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authMode, setAuthMode] = useState('signin');
  const [school, setSchool] = useState(null);
  const [schools, setSchools] = useState([]);
  const [schoolName, setSchoolName] = useState('');
  const [className, setClassName] = useState('Grade 2');
  const [section, setSection] = useState('A');
  const [studentName, setStudentName] = useState('');
  const [students, setStudents] = useState([]);
  const [scores, setScores] = useState([]);
  const [topics, setTopics] = useState([]);
  const [selectedStudent, setSelectedStudent] = useState('');
  const [topicId, setTopicId] = useState('');
  const [subjectName, setSubjectName] = useState('Mathematics');
  const [newTopicName, setNewTopicName] = useState('');
  const [marks, setMarks] = useState('5');
  const [maxMarks, setMaxMarks] = useState('10');
  const [message, setMessage] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiText, setAiText] = useState('');
  const [importTable, setImportTable] = useState('students');
  const [importFile, setImportFile] = useState(null);
  const [importBusy, setImportBusy] = useState(false);
  const [activeNav, setActiveNav] = useState('overview');
  const [demo, setDemo] = useState(!isSupabaseConfigured);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    authApi.getSession().then(({ data }) => { setSession(data.session); setLoading(false); });
    const { data: { subscription } } = authApi.onAuthStateChange((_event, s) => setSession(s));
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => { if (session) loadSchools(); }, [session]);
  useEffect(() => { if (school) loadSchoolData(); }, [school]);

  async function signIn(e) {
    e.preventDefault(); setMessage('');
    try {
      const { error } = await (authMode === 'signup' ? authApi.signUp({ email, password }) : authApi.signIn({ email, password }));
      setMessage(error?.message || (authMode === 'signup' ? 'Account created. Check your email if confirmation is enabled.' : 'Signed in.'));
    } catch (error) { setMessage(error.message); }
  }
  async function loadSchools() {
    try {
      const data = await listSchools();
      setSchools(data);
      if (!school && data.length) setSchool(data[0].schools);
    } catch (error) { setMessage(error.message); }
  }
  async function createSchool(e) {
    e.preventDefault(); setMessage('');
    try {
      const createdSchool = await createSchoolApi(schoolName);
      await loadSchools();
      setSchool(createdSchool); setSchoolName('');
    } catch (error) { setMessage(error.message); }
  }
  async function loadSchoolData() {
    try {
      const data = await getSchoolData(school.id);
      setStudents(data.students); setScores(data.scores); setTopics(data.topics);
      if (!selectedStudent && data.students.length) setSelectedStudent(data.students[0].id);
    } catch (error) { setMessage(error.message); }
  }
  async function addStudent(e) {
    e.preventDefault();
    try { await addStudentApi({ schoolId: school.id, className, section, fullName: studentName });
      setMessage('Student added.'); setStudentName(''); loadSchoolData();
    } catch (error) { setMessage(error.message); }
  }
  async function addTopic(e) {
    e.preventDefault();
    const subjectLabel = subjectName.trim();
    const topicLabel = newTopicName.trim();
    if (!subjectLabel || !topicLabel) return;
    try { await addTopicApi({ schoolId: school.id, subjectName: subjectLabel, topicName: topicLabel, gradeLevel: className });
      setMessage('Topic added.'); setNewTopicName(''); loadSchoolData();
    } catch (error) { setMessage(error.message); }
  }
  async function addScore(e) {
    e.preventDefault();
    if (!selectedStudent || !topicId) { setMessage('Select a student and topic.'); return; }
    try { await addScoreApi({ schoolId: school.id, studentId: selectedStudent, topicId, marks: Number(marks), maxMarks: Number(maxMarks) });
      setMessage('Assessment score saved.'); loadSchoolData();
    } catch (error) { setMessage(error.message); }
  }
  async function uploadCsv(e) {
    e.preventDefault();
    const form = e.currentTarget;
    if (!importFile || !school) return;
    setImportBusy(true); setMessage('');
    try {
      const multipartData = new FormData(form);
      multipartData.append('school_id', school.id);
      const { data: result } = await importCsv({ formData: multipartData });
      setMessage(`Imported ${result.imported} ${importTable.replace('_', ' ')} row(s).`);
      setImportFile(null);
      form.reset();
      await loadSchoolData();
    } catch (error) { setMessage(error.response?.data?.error || error.message); }
    finally { setImportBusy(false); }
  }
  async function runAI() {
    setAiBusy(true); setAiText(''); setMessage('');
    const student = students.find(s => s.id === selectedStudent);
    const analysis = summarizeScores(scores.filter(s => s.student_id === selectedStudent));
    if (!isSupabaseConfigured || demo) {
      setAiText(analysis.map(x => `${x.topic}: ${x.percentage}% — ${x.status}. ${makeFallbackRecommendation(x)}`).join('\n\n') || 'Add topic-level scores to generate a learning summary.');
      setAiBusy(false); return;
    }
    try {
      const { data } = await analyseLearning({ school_id: school.id, student_id: selectedStudent, student_name: student?.full_name, topic_summary: analysis });
      setAiText(data?.recommendation || 'No recommendation returned.');
    } catch (error) { setAiText(`AI service error: ${error.response?.data?.error || error.message}`); }
    finally { setAiBusy(false); }
  }

  const topicSummary = useMemo(() => summarizeScores(scores), [scores]);
  const weakTopics = topicSummary.filter(t => t.percentage < 60);
  const chartData = topicSummary.map(t => ({ topic: t.topic, score: t.percentage }));
  const average = scores.length ? Math.round(scores.reduce((a,s)=>a + Number(s.marks_obtained)/Number(s.max_marks)*100,0)/scores.length) : 0;

  if (loading) return <div className="center">Loading EduSmart App…</div>;
  if (isSupabaseConfigured && !session) return <main className="auth-shell"><section className="auth-card"><div className="brand-mark"><Brain/></div><h1>EduSmart AI</h1><p>Identify learning gaps. Personalise education.</p><form onSubmit={signIn}><label>Email<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required /></label><label>Password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} minLength="6" required /></label><button className="primary">{authMode==='signup'?'Create account':'Sign in'}</button></form><button className="link" onClick={()=>setAuthMode(authMode==='signup'?'signin':'signup')}>{authMode==='signup'?'Already registered? Sign in':'New school user? Create account'}</button>{message&&<p className="notice">{message}</p>}</section></main>;

  return <div className="app">
    <aside className="sidebar"><div className="brand"><div className="brand-mark"><Brain/></div><div><b>EduSmart App</b><small>School Intelligence</small></div></div><div className="nav-label">WORKSPACE</div><a href="#overview" className={activeNav === 'overview' ? 'active' : ''} onClick={() => setActiveNav('overview')}><ChartNoAxesCombined size={18}/> Overview</a><a href="#students" className={activeNav === 'students' ? 'active' : ''} onClick={() => setActiveNav('students')}><Users size={18}/> Students</a><a href="#learning-gaps" className={activeNav === 'learning-gaps' ? 'active' : ''} onClick={() => setActiveNav('learning-gaps')}><BookOpen size={18}/> Learning gaps</a><div className="sidebar-foot"><ShieldCheck size={17}/> Secure school workspace</div></aside>
    <main className="main">
      <header className="topbar"><div><span className="eyebrow">ACADEMIC INTELLIGENCE</span><h1>School overview</h1></div><div className="top-actions">{school && <select value={school.id} onChange={e=>setSchool(schools.find(x=>x.school_id===e.target.value)?.schools)}>{schools.map(x=><option key={x.school_id} value={x.school_id}>{x.schools.name}</option>)}</select>}{session&&<button className="ghost" onClick={()=>authApi.signOut()}><LogOut size={16}/> Sign out</button>}</div></header>
      {message&&<div className="notice">{message}</div>}
      {!school ? <section className="panel setup"><Building2/><h2>Create your school workspace</h2><p>Each school has a separate, access-controlled data space.</p><form onSubmit={createSchool}><input placeholder="School name" value={schoolName} onChange={e=>setSchoolName(e.target.value)} required/><button className="primary">Create school</button></form></section> :
      <>
        <section className="panel"><div className="panel-head"><div><h3>Bulk Import </h3><p>Upload Bulk records csv format for this school.</p></div><Users/></div><form className="inline-form" onSubmit={uploadCsv} encType="multipart/form-data"><select name="table" aria-label="Import type" value={importTable} onChange={e=>setImportTable(e.target.value)}><option value="students">Students</option><option value="subjects">Subjects</option><option value="topics">Topics</option><option value="student_scores">Student scores</option></select><input name="file" aria-label="CSV file" type="file" accept=".csv,text/csv" onChange={e=>setImportFile(e.target.files?.[0] || null)} required/><button className="primary" disabled={importBusy}>{importBusy ? 'Uploading…' : 'Upload'}</button></form><small className="disclaimer"></small></section>
        <section className="welcome"><div><span className="eyebrow light">YOUR SCHOOL, YOUR INSIGHTS</span><h2>{school.name}</h2><p>Understand learning progress and support every student.</p></div><div className="welcome-icon"><School size={42}/></div></section>
        <section className="stats" id="overview">
          <article className="stat"><span>Active Students</span><strong>{students.length}</strong><small>In this school</small></article>
          <article className="stat"><span>Average Score</span><strong>{average}%</strong><small>Across recorded scores</small></article>
          <article className="stat"><span>Topics to Review</span><strong>{weakTopics.length}</strong><small>Below 60% heuristic</small></article>
          <article className="stat"><span>Assessment Records</span><strong>{scores.length}</strong><small>Topic-level scores</small></article>
        </section>
        <section className="grid-two">
          <article className="panel"><div className="panel-head"><div><h3>Topic Performance</h3><p>Average across available score records</p></div><ChartNoAxesCombined/></div>{chartData.length?<div className="chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={chartData}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="topic" tick={{fontSize:11}}/><YAxis domain={[0,100]} tick={{fontSize:11}}/><Tooltip/><Bar dataKey="score" fill="#5268e8" radius={[7,7,0,0]}/></BarChart></ResponsiveContainer></div>:<div className="empty">Add assessment scores to see topic trends.</div>}</article>
          <article className="panel" id="learning-gaps"><div className="panel-head"><div><h3>Learning Support Signals</h3><p>Topics below the demo threshold</p></div><Brain/></div>{weakTopics.length?weakTopics.map(t=><div className="gap-row" key={t.topic}><div><b>{t.topic}</b><small>{t.subject} · {t.attempts} recorded score(s)</small></div><strong className="low">{t.percentage}%</strong></div>):<div className="empty">No topics currently flagged. More assessment data may be needed.</div>}</article>
        </section>
        <section className="grid-two">
          <article className="panel" id="students"><div className="panel-head"><div><h3>Student Records</h3><p>Manage Students</p></div><Users/></div><form className="inline-form" onSubmit={addStudent}><input placeholder="Student full name" value={studentName} onChange={e=>setStudentName(e.target.value)} required/><input aria-label="Class" value={className} onChange={e=>setClassName(e.target.value)} placeholder="Grade"/><input aria-label="Section" value={section} onChange={e=>setSection(e.target.value)} placeholder="Section"/><button className="primary"><Plus size={16}/> Add</button></form><div className="table-wrap"><table><thead><tr><th>Student</th><th>Class</th></tr></thead><tbody>{students.map(s=><tr key={s.id}><td>{s.full_name}</td><td>{s.classes?.name} {s.classes?.section}</td></tr>)}</tbody></table>{!students.length&&<div className="empty">No students added yet.</div>}</div></article>
          <article className="panel"><div className="panel-head"><div><h3>Curriculum Topics</h3><p>Add subjects and topics before recording scores</p></div><BookOpen/></div><form className="stack-form" onSubmit={addTopic}><label>Subject<input value={subjectName} onChange={e=>setSubjectName(e.target.value)} placeholder="Mathematics" required/></label><label>Topic name<input value={newTopicName} onChange={e=>setNewTopicName(e.target.value)} placeholder="Subtraction" required/></label><button className="primary"><Plus size={16}/> Add topic</button></form><div className="topic-list">{topics.map(t=><span key={t.id}>{t.subjects?.name} · {t.name}</span>)}</div></article>
          <article className="panel"><div className="panel-head"><div><h3>Record Assessment</h3><p>Enter a score against a curriculum topic</p></div><BookOpen/></div><form className="stack-form" onSubmit={addScore}><label>Student<select value={selectedStudent} onChange={e=>setSelectedStudent(e.target.value)} required><option value="">Select student</option>{students.map(s=><option key={s.id} value={s.id}>{s.full_name}</option>)}</select></label><label>Topic<select value={topicId} onChange={e=>setTopicId(e.target.value)} required><option value="">Select topic</option>{topics.map(t=><option key={t.id} value={t.id}>{t.subjects?.name} — {t.name}</option>)}</select></label><div className="two-inputs"><label>Marks<input type="number" min="0" step="0.5" value={marks} onChange={e=>setMarks(e.target.value)} required/></label><label>Out of<input type="number" min="1" step="0.5" value={maxMarks} onChange={e=>setMaxMarks(e.target.value)} required/></label></div><button className="primary">Save assessment score</button></form><button className="link" onClick={()=>loadSchoolData()}><RefreshCw size={14}/> Refresh records</button></article>
        </section>
        <section className="panel ai-panel"><div className="ai-title"><div className="ai-badge"><Brain/></div><div><h3>Learning Assistant</h3><p>Generate a teacher-reviewed learning summary for a student.</p></div></div><div className="ai-controls"><select value={selectedStudent} onChange={e=>setSelectedStudent(e.target.value)}><option value="">Select student</option>{students.map(s=><option key={s.id} value={s.id}>{s.full_name}</option>)}</select><button className="primary" disabled={!selectedStudent||aiBusy} onClick={runAI}>{aiBusy?'Analysing…':'Analyse Report'}</button></div>{aiText&&<div className="ai-output"><b>Learning support suggestions</b><p>{aiText}</p></div>}<small className="disclaimer">Edusmart App</small></section>
      </>}
      <footer><h1>EduSmart App · Multi-school academic intelligence.</h1></footer>
    </main>
  </div>;
}
