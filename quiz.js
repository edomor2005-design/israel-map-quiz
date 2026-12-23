// Seterra-style quiz state. Pure logic, no DOM, so test_quiz.mjs can run it in node.

export function newQuiz(ids, rand = Math.random) {
  const queue = [...ids];
  for (let i = queue.length - 1; i > 0; i--) {           // Fisher-Yates shuffle
    const j = Math.floor(rand() * (i + 1));
    [queue[i], queue[j]] = [queue[j], queue[i]];
  }
  return { queue, total: ids.length, correct: 0, wrong: 0, misses: {}, answered: new Set(), done: false };
}

export const current = q => q.queue[0];
export const missesNow = q => q.misses[q.queue[0]] || 0;
export const score = q => (q.correct + q.wrong ? Math.round(100 * q.correct / (q.correct + q.wrong)) : 0);

// Returns true when the answer is right. A wrong answer counts a miss and keeps the question.
export function answer(q, id) {
  const cur = q.queue[0];
  if (id === cur) {
    q.misses[cur] ||= 0;
    q.correct++;
    q.answered.add(cur);
    q.queue.shift();
    q.done = q.queue.length === 0;
    return true;
  }
  q.wrong++;
  q.misses[cur] = (q.misses[cur] || 0) + 1;
  return false;
}

export function skip(q) { q.queue.push(q.queue.shift()); }   // to the back, no penalty

export const missedIds = q => Object.keys(q.misses).filter(id => q.misses[id] > 0).map(Number);

// Type-mode hint after n wrong tries: last char, +first, 2 first + 2 last, then the full name.
export function hint(name, n) {
  if (n <= 0) return '';
  if (n >= 4) return name;
  const a = [...name], L = a.length;
  const show = i => (n === 1 ? i === L - 1 : n === 2 ? i === 0 || i === L - 1 : i < 2 || i >= L - 2);
  return a.map((c, i) => (show(i) ? c : '*')).join('');
}

// Forgiving match: case, niqqud, geresh/apostrophes, quotes/gershayim, hyphens, brackets, extra spaces.
export const normalize = s => s.toLowerCase()
  .replace(/[\u0591-\u05C7]/g, '')
  .replace(/['’‘`׳"“”״\-–—־.,()]/g, '')
  .replace(/\s+/g, '');                  // spaces ignored too: 'תל אביב-יפו' = 'תל אביב יפו'
