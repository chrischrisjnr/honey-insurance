// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const U = require('../experiment/talk-it-through/understand.js');

const NOW = new Date(2026, 11, 6, 10); // Sunday 6 December 2026
const ymd = (d) => d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();

function talk(lines, now = NOW) {
  const convo = [{ id: 0, who: 'assistant', ...U.OPENER }];
  const asked = new Set(['open']);
  const replies = [];
  let prev = U.analyze([], now);
  let id = 1;
  for (const line of lines) {
    convo.push({ id: id++, who: 'you', text: U.normalise(line) });
    const st = U.analyze(convo, now);
    const reply = U.nextTurn(prev, st, asked);
    asked.add(reply.key);
    convo.push({ id: id++, who: 'assistant', ...reply });
    replies.push(reply);
    prev = st;
  }
  return { st: prev, replies, convo };
}

test('reads dates said the way people say them', () => {
  assert.equal(ymd(U.parseDates('Friday night, the twentieth', NOW)[0].date), '2026-11-20');
  assert.equal(U.parseDates('Friday night, the twentieth', NOW)[0].part, 'night');
  assert.equal(ymd(U.parseDates('yesterday', NOW)[0].date), '2026-12-5');
  assert.equal(ymd(U.parseDates('on the 3rd of December', NOW)[0].date), '2026-12-3');
  assert.equal(ymd(U.parseDates('two days ago', NOW)[0].date), '2026-12-4');
  assert.equal(ymd(U.parseDates('the twenty-first', NOW)[0].date), '2026-11-21');
  assert.deepEqual(U.parseDates('last Friday and Saturday', NOW).map((d) => ymd(d.date)), ['2026-12-4', '2026-12-5']);
  assert.equal(U.parseDates('on the second floor', NOW).length, 0);
});

test('the sample walk-through fills in the whole claim', () => {
  const { st } = talk(U.sampleScript(NOW));
  assert.equal(ymd(st.when.date), '2026-11-20');
  assert.equal(st.cause.label, 'Storm or flood');
  assert.equal(st.specific, 'Heavy rain');
  assert.deepEqual(st.areas.map((a) => a.name), ['Living area']);
  assert.deepEqual(st.items.map((i) => i.name), ['Ceiling', 'Light fitting', 'Carpet']);
  assert.deepEqual(st.items[0].details, ['letting water through', 'stained', 'bubbling']);
  assert.equal(st.items[2].size, 1);
  assert.equal(st.claimFor, 'Home');
  assert.equal(st.photos.length, 2);
  assert.deepEqual(st.repeat.dates.map(ymd), ['2026-12-4', '2026-12-5']);
  assert.ok(st.flags.electrics, 'notices water near the downlight');
  assert.ok(st.flags.feeling, 'notices they are stressed');
  assert.equal(st.mitigation[0].text, 'A bucket is catching the water');
  assert.equal(st.history.length, 2);
  assert.equal(st.done, true);
  assert.equal(st.items.some((i) => i.key === 'roof'), false, 'an old roof is not damage');
});

test('it is kind first, careful second, and never asks twice', () => {
  const { replies } = talk(U.sampleScript(NOW));
  assert.match(replies[0].text, /stressful/);
  assert.equal(replies[0].key, 'area');
  assert.match(replies[2].text, /switchboard/);
  assert.equal(replies[replies.length - 1].key, 'done');
  const questionKeys = replies.map((r) => r.key).filter((k) => !['open', 'done'].includes(k));
  assert.equal(new Set(questionKeys).size, questionKeys.length);
});

test('it does not ask for what it already heard', () => {
  const { replies } = talk(['A pipe burst in the kitchen yesterday and the cabinets are swollen.']);
  assert.notEqual(replies[0].key, 'area');
  assert.notEqual(replies[0].key, 'when');
  assert.notEqual(replies[0].key, 'cause');
  assert.equal(replies[0].key, 'photo');
});

test('it takes corrections', () => {
  const { st } = talk(['The storm was on Friday.', 'Actually, it was Thursday.']);
  assert.equal(ymd(st.when.date), '2026-12-3');
});

test('"no" answers the question that was asked', () => {
  const convo = [
    { id: 1, who: 'you', text: 'The bedroom window is cracked from the hail.' },
    { id: 2, who: 'assistant', key: 'repeat', text: 'Has it happened more than once?' },
    { id: 3, who: 'you', text: 'No, just the once.' }
  ];
  const st = U.analyze(convo, NOW);
  assert.equal(st.repeat.none, true);
});

test('danger comes before everything else', () => {
  const { replies } = talk(['There are sparks coming from the power point and water everywhere.']);
  assert.equal(replies[0].key, 'safety');
  assert.match(replies[0].text, /000/);
});

test('the written story uses only what was said, and marks the gaps', () => {
  const full = U.story(talk(U.sampleScript(NOW)).st);
  assert.equal(full.some((s) => s.missing), false);
  assert.match(full.map((s) => s.text).join(''), /On Friday 20 November, at night, a storm with heavy rain caused damage in the living area\./);
  const thin = U.story(U.analyze([{ id: 1, who: 'you', text: 'The carpet is wet.' }], NOW));
  assert.ok(thin.some((s) => s.missing && /When/.test(s.text)));
});

test('every highlighted quote is really in the transcript', () => {
  const { st, convo } = talk(U.sampleScript(NOW));
  const ev = U.evidence(st);
  for (const [turn, spans] of Object.entries(ev)) {
    const text = convo.find((t) => t.id === +turn).text;
    spans.forEach((s) => assert.ok(text.includes(s), `"${s}" not in turn ${turn}`));
  }
});
