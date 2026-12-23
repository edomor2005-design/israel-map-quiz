import * as Q from './quiz.js';

// ---------- text ----------
const T = {
  he: { title: 'חידון יישובי ישראל', mode: 'מצב', pin: 'סימון', hard: 'סימון (קשה)', type: 'הקלדה', learn: 'לימוד',
    regions: 'אזורים', kinds: 'סוגי יישובים', all: 'הכל', none: 'כלום', showNames: 'הצג את כל השמות', start: 'התחל',
    skip: 'דלג', submit: 'שלח', clickOn: 'לחץ על', typeName: 'הקלד את שם היישוב המסומן', welldone: 'כל הכבוד! התוצאה שלך:',
    score: 'ציון', time: 'זמן', game: 'חידון', date: 'תאריך', again: 'שחק שוב', review: 'חזרה על הטעויות', menu: 'תפריט', borderNote: 'קו מקווקו: גבול לא רשמי מ-OpenStreetMap (יהודה ושומרון)',
    questions: 'שאלות', best: 'שיא', other: 'English', allIsrael: 'כל הארץ', explore: 'רחף מעל נקודה כדי לראות את שמה' },
  en: { title: 'Israel Localities Quiz', mode: 'Mode', pin: 'Pin', hard: 'Pin (Hard)', type: 'Type', learn: 'Learn',
    regions: 'Regions', kinds: 'Settlement kinds', all: 'All', none: 'None', showNames: 'Show all names', start: 'Start',
    skip: 'Skip', submit: 'Submit', clickOn: 'Click on', typeName: 'Type the name of the marked locality', welldone: 'Well done! Your score:',
    score: 'Score', time: 'Time', game: 'Game', date: 'Date', again: 'Play again', review: 'Review', menu: 'Menu', borderNote: 'Dashed line: unofficial border from OpenStreetMap (Judea & Samaria)',
    questions: 'questions', best: 'Best', other: 'עברית', allIsrael: 'All of Israel', explore: 'Hover over a dot to see its name' },
};
const KINDS = [
  ['big', 'ערים גדולות (100,000+)', 'Big cities (100,000+)'],
  ['city', 'ערים', 'Cities'],
  ['town', 'מועצות מקומיות', 'Towns (local councils)'],
  ['kibbutz', 'קיבוצים', 'Kibbutzim'],
  ['moshav', 'מושבים', 'Moshavim'],
  ['community', 'יישובים קהילתיים', 'Community settlements'],
  ['village', 'כפרים ויישובים אחרים', 'Villages & other'],
];
const ON_DOT_PX = 7;                                            // this close to a dot beats the border it lies in
const PICK_PX = { mouse: 14, touch: 22 };                        // nearest-dot click radius, screen px
const DOT_R = 3.2, TARGET_R = 6;

// ---------- state ----------
const saved = JSON.parse(localStorage.getItem('imq-settings') || '{}');
let lang = saved.lang || 'he';
const S = { regions: new Set(saved.regions || []), kinds: new Set(saved.kinds || KINDS.map(k => k[0])) };
let mode = saved.mode || 'pin';
let quiz = null, quizIds = null, startedAt = 0, timerId = 0, finalMs = 0, reviewing = false;

const [map, locs, areas] = await Promise.all(['map', 'localities', 'areas'].map(f => fetch(`data/${f}.json`).then(r => r.json())));
const byId = new Map(locs.map(l => [l.id, l]));
if (!saved.regions) map.regions.forEach(r => S.regions.add(r.properties.id));
const nameOf = l => l[lang];
const t = k => T[lang][k];
const $ = id => document.getElementById(id);

// ---------- map ----------
const svg = d3.select('#map'), world = d3.select('#world');
const projection = d3.geoMercator().precision(0);
const path = d3.geoPath(projection);
const regionFC = { type: 'FeatureCollection', features: map.regions };
let K = 1;                                                      // current zoom scale

const regionSel = d3.select('#regions').selectAll('path').data(map.regions).join('path');
const neighbourSel = d3.select('#neighbours').selectAll('path').data(map.neighbours).join('path');
const lakeSel = d3.select('#lakes').selectAll('path').data(map.lakes).join('path');
const areaSel = d3.select('#areas').selectAll('path').data(areas).join('path');
const dotSel = d3.select('#dots').selectAll('circle').data(locs).join('circle');

function layout() {
  const w = innerWidth, h = innerHeight, pad = 20;
  const left = $('menu').hidden || w < 700 ? pad : 340;  // keep the map clear of the menu
  projection.fitExtent([[lang === 'he' ? pad : left, pad + 40], [lang === 'he' ? w - left : w - pad, h - pad]], regionFC);
  regionSel.attr('d', path); neighbourSel.attr('d', path); lakeSel.attr('d', path); areaSel.attr('d', path);
  locs.forEach(l => { [l.x, l.y] = projection([l.lon, l.lat]); });
  dotSel.attr('cx', d => d.x).attr('cy', d => d.y);
  zoom.extent([[0, 0], [w, h]]).translateExtent([[-w, -h], [2 * w, 2 * h]]);
  sizeDots();
}

const zoom = d3.zoom().scaleExtent([1, 60]).clickDistance(5).on('zoom', e => {
  world.attr('transform', e.transform);
  K = e.transform.k;
  sizeDots();
  declutter();
  placeTypebox();
});
svg.call(zoom).on('dblclick.zoom', null);

function sizeDots() {
  dotSel.attr('r', d => (d.id === (quiz && mode === 'type' && Q.current(quiz)) ? TARGET_R : DOT_R) / K).attr('stroke-width', 0.8 / K);
  d3.selectAll('#labels text').attr('font-size', 13 / K).attr('stroke-width', 3 / K)
    .attr('x', function () { return byId.get(+this.dataset.id).x; }).attr('y', function () { return byId.get(+this.dataset.id).y - 6 / K; });
}

$('zin').onclick = () => svg.transition().duration(300).call(zoom.scaleBy, 2);
$('zout').onclick = () => svg.transition().duration(300).call(zoom.scaleBy, 0.5);
$('zreset').onclick = () => svg.transition().duration(400).call(zoom.transform, d3.zoomIdentity);

// ---------- filters ----------
const active = l => S.regions.has(l.region) && S.kinds.has(l.kind);
const activeIds = () => locs.filter(active).map(l => l.id);
const comboKey = () => `imq-best|${mode}|${[...S.regions].sort()}|${[...S.kinds].sort()}`;

function buildLists() {
  const list = (el, items, set) => {
    $(el).innerHTML = '';
    for (const [id, label, count] of items) {
      const lab = document.createElement('label');
      lab.innerHTML = `<input type="checkbox" ${set.has(id) ? 'checked' : ''}> <span></span><small>${count}</small>`;
      lab.querySelector('span').textContent = label;
      lab.querySelector('input').onchange = e => { e.target.checked ? set.add(id) : set.delete(id); refresh(); };
      $(el).append(lab);
    }
  };
  const n = (f) => locs.filter(f).length;
  list('regions-list', map.regions.map(r => [r.properties.id, r.properties[lang], n(l => l.region === r.properties.id)]), S.regions);
  list('kinds-list', KINDS.map(([id, he, en]) => [id, lang === 'he' ? he : en, n(l => l.kind === id)]), S.kinds);
}
for (const b of document.querySelectorAll('[data-all]')) b.onclick = () => {
  const set = S[b.dataset.all];
  (b.dataset.all === 'regions' ? map.regions.map(r => r.properties.id) : KINDS.map(k => k[0])).forEach(x => set.add(x));
  buildLists(); refresh();
};
for (const b of document.querySelectorAll('[data-none]')) b.onclick = () => { S[b.dataset.none].clear(); buildLists(); refresh(); };

function refresh() {
  const n = activeIds().length;
  $('start').textContent = mode === 'learn' ? t('start') : `${t('start')} · ${n} ${t('questions')}`;
  $('start').disabled = n === 0 && mode !== 'learn';
  const best = JSON.parse(localStorage.getItem(comboKey()) || 'null');
  $('best').textContent = best ? `${t('best')}: ${best.score}% · ${fmt(best.ms)}` : '';
  $('names-row').hidden = mode !== 'learn';
  localStorage.setItem('imq-settings', JSON.stringify({ lang, mode, regions: [...S.regions], kinds: [...S.kinds] }));
  paint();
}

$('mode').onchange = e => { mode = e.target.value; refresh(); };
$('show-names').onchange = () => paint();
$('lang').onclick = () => { lang = lang === 'he' ? 'en' : 'he'; applyLang(); };

function applyLang() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'he' ? 'rtl' : 'ltr';
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  for (const o of $('mode').options) o.textContent = t(o.value);
  $('mode').value = mode;
  $('lang').textContent = t('other');
  $('typein').dir = lang === 'he' ? 'rtl' : 'ltr';
  buildLists(); layout(); refresh();
  if (quiz) ask();
}

// ---------- painting ----------
function paint() {
  regionSel.classed('off', d => !S.regions.has(d.properties.id));
  const inReview = reviewing && quizIds ? new Set(quizIds) : null;
  const stateOf = d => {
    if (!active(d) || (inReview && !inReview.has(d.id))) return 'off';
    if (!quiz) return '';
    const cur = Q.current(quiz);
    if (d.id === cur) return mode === 'type' ? 'target' : (Q.missesNow(quiz) >= 3 ? 'blink' : '');
    const m = quiz.misses[d.id] || 0;
    if (!quiz.answered.has(d.id) || mode === 'hard') return '';          // hard: answers don't stay shown
    return 'm' + Math.min(m, 3);
  };
  dotSel.attr('class', stateOf);
  areaSel.attr('class', a => stateOf(byId.get(a.id)) + (a.properties.osm ? ' osm' : ''));
  // stacking: greyed-out dots at the bottom, then plain, then answered / target
  dotSel.filter(function () { return !this.classList.contains('off'); }).raise();
  dotSel.filter(function () { return this.classList.length && !this.classList.contains('off'); }).raise();
  if (quiz && mode === 'type') dotSel.filter(d => d.id === Q.current(quiz)).raise();
  sizeDots();
  drawNames();
}

function drawNames() {
  const show = mode === 'learn' && !quiz && $('show-names').checked ? locs.filter(active) : [];
  d3.select('#labels').selectAll('text.perm').data(show, d => d.id).join('text')
    .attr('class', 'perm').attr('text-anchor', 'middle').attr('data-id', d => d.id).text(nameOf);
  sizeDots();
  declutter();
}

// Learn mode: hide names that would overlap a bigger place's name; zooming in reveals more.
function declutter() {
  const perm = d3.selectAll('#labels text.perm');
  if (perm.empty()) return;
  const tr = d3.zoomTransform(svg.node()), kept = [], visible = new Set();
  for (const l of perm.data().sort((a, b) => b.pop - a.pop)) {
    const x = tr.applyX(l.x), y = tr.applyY(l.y), hw = nameOf(l).length * 3.8 + 3;   // ~7.6 px per letter
    if (x < -50 || y < -20 || x > innerWidth + 50 || y > innerHeight + 20) continue;
    if (kept.some(o => Math.abs(o.x - x) < o.hw + hw && Math.abs(o.y - y) < 16)) continue;
    kept.push({ x, y, hw }); visible.add(l.id);
  }
  perm.attr('display', d => (visible.has(d.id) ? null : 'none'));
}

function flash(l) {
  d3.select('#labels').selectAll(`text.flash[data-id="${l.id}"]`).remove();
  const el = d3.select('#labels').append('text').attr('class', 'flash').attr('text-anchor', 'middle').attr('data-id', l.id).text(nameOf(l));
  sizeDots();
  setTimeout(() => el.remove(), 1200);
}

// ---------- picking ----------
// A click right on a dot picks it; else the place whose border it is in; else the nearest dot in reach.
function nearest(ev, candidates) {
  const [mx, my] = d3.pointer(ev, svg.node());
  const tr = d3.zoomTransform(svg.node());
  const max = PICK_PX[ev.pointerType === 'touch' ? 'touch' : 'mouse'];
  let best = null, bd = max * max;
  for (const l of candidates) {
    const dx = tr.applyX(l.x) - mx, dy = tr.applyY(l.y) - my, d = dx * dx + dy * dy;
    if (d <= bd) { bd = d; best = l; }
  }
  if (best && bd <= ON_DOT_PX * ON_DOT_PX) return best;
  const area = document.elementsFromPoint(ev.clientX, ev.clientY).find(el => el.parentNode?.id === 'areas');
  const inside = area && byId.get(area.__data__.id);
  return inside && candidates.includes(inside) ? inside : best;
}

svg.on('click', ev => {
  if (mode === 'learn') { const l = nearest(ev, locs.filter(active)); if (l) flash(l); return; }
  if (!quiz || quiz.done || mode === 'type') return;
  const pool = reviewing ? quizIds.map(id => byId.get(id)) : locs.filter(active);
  const l = nearest(ev, pool);
  if (!l) return;                                               // empty land / sea: free
  if (quiz.answered.has(l.id) && mode !== 'hard') return;                      // locked answers ignore clicks
  if (Q.answer(quiz, l.id)) next(); else { flash(l); paint(); updateHud(); }
});

svg.on('mousemove', ev => {
  const tip = $('tip');
  const l = mode === 'learn' && !quiz ? nearest(ev, locs.filter(active)) : null;   // names on hover only in Learn
  tip.hidden = !l;
  if (l) {
    tip.textContent = mode === 'learn' ? `${nameOf(l)} · ${l.pop.toLocaleString()}` : nameOf(l);
    tip.style.left = ev.clientX + 12 + 'px'; tip.style.top = ev.clientY + 12 + 'px';
  }
});

// ---------- game flow ----------
const fmt = ms => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

function start(ids, isReview = false) {
  reviewing = isReview;
  quizIds = ids;
  quiz = Q.newQuiz(ids);
  $('menu').hidden = true; $('end').hidden = true; $('hud').hidden = false;
  layout();
  svg.call(zoom.transform, d3.zoomIdentity);
  startedAt = performance.now();
  clearInterval(timerId);
  timerId = setInterval(() => { $('timer').textContent = fmt(performance.now() - startedAt); }, 250);
  $('timer').textContent = '00:00';
  ask();
}

function ask() {
  const l = byId.get(Q.current(quiz));
  $('prompt').textContent = mode === 'type' ? t('typeName') : `${t('clickOn')} ${nameOf(l)}`;
  $('typebox').hidden = mode !== 'type';
  if (mode === 'type') { $('typein').value = ''; $('typehint').textContent = ''; $('typein').focus(); }
  paint(); updateHud(); placeTypebox();
}

function updateHud() {
  $('progress').textContent = `${quiz.correct}/${quiz.total} | ${Q.score(quiz)}%`;
}

function next() {
  if (!quiz.done) return ask();
  finalMs = performance.now() - startedAt;
  clearInterval(timerId);
  $('timer').textContent = fmt(finalMs);
  updateHud(); paint();
  $('typebox').hidden = true;
  showEnd();
}

function showEnd() {
  const sc = Q.score(quiz);
  $('e-score').textContent = sc + '%';
  $('e-time').textContent = fmt(finalMs);
  const regs = S.regions.size === map.regions.length ? t('allIsrael') : map.regions.filter(r => S.regions.has(r.properties.id)).map(r => r.properties[lang]).join(', ');
  const kinds = S.kinds.size === KINDS.length ? '' : ' · ' + KINDS.filter(k => S.kinds.has(k[0])).map(k => (lang === 'he' ? k[1] : k[2])).join(', ');
  $('e-game').textContent = regs + kinds + (reviewing ? ` (${t('review')})` : '');
  $('e-mode').textContent = t(mode);
  $('e-date').textContent = new Date().toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-GB');
  $('e-best').textContent = '';
  if (!reviewing) {
    const key = comboKey(), best = JSON.parse(localStorage.getItem(key) || 'null');
    if (!best || sc > best.score || (sc === best.score && finalMs < best.ms)) {
      localStorage.setItem(key, JSON.stringify({ score: sc, ms: finalMs }));
      if (best) $('e-best').textContent = `🏆 ${t('best')}!`;
    } else $('e-best').textContent = `${t('best')}: ${best.score}% · ${fmt(best.ms)}`;
  }
  $('review').disabled = Q.missedIds(quiz).length === 0;
  $('end').hidden = false;
}

function toMenu() {
  clearInterval(timerId);
  quiz = null; reviewing = false;
  $('hud').hidden = true; $('end').hidden = true; $('typebox').hidden = true; $('menu').hidden = false;
  svg.call(zoom.transform, d3.zoomIdentity);
  layout(); refresh();
}

$('start').onclick = () => {
  if (mode === 'learn') { $('menu').hidden = true; $('hud').hidden = false; $('prompt').textContent = t('explore');
    $('progress').textContent = ''; $('timer').textContent = ''; $('skip').hidden = true; layout(); paint(); return; }
  $('skip').hidden = false;
  start(activeIds());
};
$('again').onclick = () => start(reviewing ? quizIds : activeIds(), reviewing);
$('review').onclick = () => start(Q.missedIds(quiz), true);
$('tomenu').onclick = toMenu;
$('quit').onclick = toMenu;
$('skip').onclick = () => { if (quiz && !quiz.done) { Q.skip(quiz); ask(); } };
addEventListener('keydown', e => {
  if (e.altKey && e.code === 'KeyS') { e.preventDefault(); $('skip').click(); }
  if (e.key === 'Escape' && $('menu').hidden) toMenu();
});

// ---------- type mode ----------
function placeTypebox() {
  if (!quiz || mode !== 'type' || quiz.done) return;
  const l = byId.get(Q.current(quiz)), tr = d3.zoomTransform(svg.node()), box = $('typebox');
  const x = Math.min(Math.max(tr.applyX(l.x) + 14, 8), innerWidth - 240);
  const dy = tr.applyY(l.y), beside = x >= tr.applyX(l.x) + 14;          // no room beside the dot: go under it, or over it
  const y = Math.min(Math.max(beside ? dy - 16 : dy + 90 > innerHeight ? dy - 80 : dy + 14, 60), innerHeight - 70);
  box.style.left = x + 'px'; box.style.top = y + 'px';
}

$('typebox').onsubmit = e => {
  e.preventDefault();
  const typed = $('typein').value;
  if (!quiz || quiz.done || !typed.trim()) return;
  const l = byId.get(Q.current(quiz));
  const ok = [nameOf(l), nameOf(l).replace(/\s*\(.*?\)\s*/g, '')].some(n => Q.normalize(n) === Q.normalize(typed));
  if (Q.answer(quiz, ok ? l.id : -1)) return next();
  $('typehint').textContent = Q.hint(nameOf(l), Q.missesNow(quiz));
  paint(); updateHud();
};

addEventListener('resize', () => { layout(); placeTypebox(); });
$('mode').value = mode;
applyLang();
