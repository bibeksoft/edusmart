export function summarizeScores(scores) {
  const byTopic = new Map();
  for (const row of scores || []) {
    const key = row.topic_id;
    const current = byTopic.get(key) || { topic: row.topics?.name || 'Topic', subject: row.topics?.subjects?.name || 'Subject', earned: 0, possible: 0, attempts: 0 };
    current.earned += Number(row.marks_obtained);
    current.possible += Number(row.max_marks);
    current.attempts += 1;
    byTopic.set(key, current);
  }
  return [...byTopic.values()].map(x => ({ ...x, percentage: x.possible ? Math.round(x.earned / x.possible * 100) : 0, status: x.possible && x.earned / x.possible < .6 ? 'Needs support' : 'Progressing' }));
}

export function makeFallbackRecommendation(topic) {
  return `Review ${topic.topic} using visual examples, practise 5–10 age-appropriate questions, then reassess. A teacher should verify the learning gap and adapt the activity to the student's needs.`;
}