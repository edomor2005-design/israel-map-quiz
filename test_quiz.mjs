// node test_quiz.mjs — checks the quiz rules against what was measured on Seterra.
import assert from 'node:assert/strict';
import { newQuiz, current, answer, skip, score, missedIds, hint, normalize, missesNow } from './quiz.js';

const q = newQuiz([1, 2, 3], () => 0);
assert.equal(q.queue.length, 3);
assert.equal(score(q), 0);                         // 0% before any answer

const a = current(q);
assert.equal(answer(q, -1), false);                // one miss...
assert.equal(answer(q, a), true);                  // ...then right: 1/2
assert.equal(score(q), 50);
const b = current(q);
for (let i = 0; i < 4; i++) answer(q, -1);         // misses are never capped
assert.equal(missesNow(q), 4);
skip(q);                                           // skip: back of queue, score unchanged
assert.equal(q.queue.at(-1), b);
assert.equal(score(q), 17);                        // 1 / (1 + 5) = 16.7 -> 17
answer(q, current(q)); answer(q, current(q));      // c first try, then b
assert.ok(q.done);
assert.equal(q.misses[b], 4);
assert.deepEqual(missedIds(q).sort(), [a, b].sort());
assert.equal(score(q), 38);                        // 3 / 8

assert.equal(newQuiz([1, 2, 3, 4], () => 0.5).queue.length, 4);

// Seterra hint sequence for "Czech Republic (Czechia)"
const n = 'Czech Republic (Czechia)';
assert.equal(hint(n, 1), '*'.repeat(23) + ')');
assert.equal(hint(n, 2), 'C' + '*'.repeat(22) + ')');
assert.equal(hint(n, 3), 'Cz' + '*'.repeat(20) + 'a)');
assert.equal(hint(n, 4), n);

assert.equal(normalize(' Kiryat  Ata '), 'kiryatata');
assert.equal(normalize('תל אביב-יפו'), normalize('תל אביב יפו'));
assert.equal(normalize('בני עי"ש'), normalize('בני עי״ש'));
assert.equal(normalize("ג'סר א-זרקא"), normalize('גסר אזרקא'));
assert.equal(normalize('תל אביב -יפו'), normalize('תל אביב יפו'));
assert.equal(normalize('שָׁלוֹם'), 'שלום');
console.log('quiz rules ok');
