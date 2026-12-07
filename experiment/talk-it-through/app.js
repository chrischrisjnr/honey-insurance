/*
 * Talk it through: the demo app.
 * Five phone screens (start, listen, summary, transcript, done), a real
 * microphone via the browser's speech recognition, a typed fallback, and a
 * scripted sample that runs through exactly the same engine.
 */
(function () {
  'use strict';

  const U = window.Understand;
  const $ = (sel, el) => (el || document).querySelector(sel);
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const canTalk = !!Recognition;
  const canSpeak = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

  /* ---------- State ---------- */

  const S = {
    screen: 'start',
    safe: null,
    convo: [],            // { id, who: 'you' | 'assistant', text, key?, at }
    asked: new Set(),
    analysis: U.analyze([]),
    mode: 'idle',         // idle | mic | sample
    interim: '',
    t0: null,
    urgentPick: null,     // tapped on the summary screen
    photoUrls: {},        // spoken photo index -> object URL
    extraPhotos: [],      // { label, url } from the camera button
    highlight: true,
    focusTurn: null,
    openItem: 0,
    speak: false,
    saying: false,
    fresh: new Set(),     // fact keys that changed on the last turn
    log: []
  };
  let seq = 0;
  let rec = null;
  let sampleRun = 0;
  let clockTimer = null;

  const screenEl = $('#screen');

  /* ---------- Conversation ---------- */

  function elapsed() { return S.t0 ? Math.round((Date.now() - S.t0) / 1000) : 0; }
  function clock(s) { return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }

  function assistantSays(reply) {
    S.asked.add(reply.key);
    S.convo.push({ id: ++seq, who: 'assistant', text: reply.text, key: reply.key, at: elapsed() });
    return say(reply.text);
  }

  function addUser(raw) {
    const text = U.normalise(String(raw || '')).replace(/\s+/g, ' ').trim();
    if (!text) return;
    if (!S.t0) S.t0 = Date.now();
    const prev = S.analysis;
    S.convo.push({ id: ++seq, who: 'you', text: text[0].toUpperCase() + text.slice(1), at: elapsed() });
    S.analysis = U.analyze(S.convo);
    noteChanges(prev, S.analysis);
    const done = assistantSays(U.nextTurn(prev, S.analysis, S.asked));
    S.interim = '';
    if (S.screen === 'listen') updateListen();
    return done;
  }

  function noteChanges(prev, next) {
    const before = {};
    U.facts(prev).forEach((f) => { before[f.key] = f.value; });
    S.fresh = new Set();
    U.facts(next).forEach((f) => {
      if (before[f.key] === f.value) return;
      S.fresh.add(f.key);
      S.log.unshift(f);
    });
    renderLog();
  }

  function resetAll() {
    stopMic();
    stopSample();
    if (canSpeak) window.speechSynthesis.cancel();
    Object.values(S.photoUrls).forEach((u) => URL.revokeObjectURL(u));
    S.extraPhotos.forEach((p) => URL.revokeObjectURL(p.url));
    Object.assign(S, {
      screen: 'start', safe: null, convo: [], asked: new Set(), analysis: U.analyze([]),
      mode: 'idle', interim: '', t0: null, urgentPick: null, photoUrls: {}, extraPhotos: [],
      highlight: true, focusTurn: null, openItem: 0, saying: false, fresh: new Set(), log: []
    });
    clearInterval(clockTimer);
    renderLog();
  }

  /* ---------- Voice out ---------- */

  let voice = null;
  function pickVoice() {
    const vs = window.speechSynthesis.getVoices();
    voice = vs.find((v) => /en-AU/i.test(v.lang)) || vs.find((v) => /en-GB/i.test(v.lang)) || vs.find((v) => /^en/i.test(v.lang)) || null;
  }
  if (canSpeak) { pickVoice(); window.speechSynthesis.onvoiceschanged = pickVoice; }

  /** Speaks if switched on. Resolves when finished (or after a reading pause). */
  function say(text) {
    if (!S.speak || !canSpeak) return wait(Math.min(3200, 900 + text.length * 22));
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      if (voice) u.voice = voice;
      u.rate = 1.02;
      const end = () => { S.saying = false; resolve(); };
      u.onend = end; u.onerror = end;
      S.saying = true;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    });
  }

  /* ---------- Voice in ---------- */

  function startMic() {
    if (!canTalk) {
      toast('Voice isn’t available in this browser. Type below, or play the sample.');
      const input = $('#say-input');
      if (input) input.focus();
      return;
    }
    stopSample();
    rec = new Recognition();
    rec.lang = 'en-AU';
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      if (S.saying) return; // don't transcribe our own voice
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) addUser(r[0].transcript);
        else interim += r[0].transcript;
      }
      S.interim = interim;
      updateHeard();
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        stopMic();
        toast('The microphone is blocked. You can type instead, or play the sample.');
      } else if (e.error === 'audio-capture') {
        stopMic();
        toast('No microphone found. You can type instead, or play the sample.');
      }
    };
    rec.onend = () => {
      // Browsers stop after a silence; keep listening until the person pauses.
      if (S.mode === 'mic' && rec) { try { rec.start(); } catch (err) { /* already started */ } }
    };
    try { rec.start(); } catch (err) { /* already started */ }
    S.mode = 'mic';
    startClock();
    updateListen();
  }

  function stopMic() {
    if (rec) {
      const r = rec;
      rec = null;
      r.onend = null;
      try { r.stop(); } catch (err) { /* not started */ }
    }
    if (S.mode === 'mic') S.mode = 'idle';
    S.interim = '';
    if (S.screen === 'listen') updateListen();
  }

  function startClock() {
    if (!S.t0) S.t0 = Date.now();
    clearInterval(clockTimer);
    clockTimer = setInterval(() => {
      const c = $('#clock');
      if (c) c.textContent = clock(elapsed());
    }, 1000);
  }

  /* ---------- Sample walk-through ---------- */

  function stopSample() {
    sampleRun++;
    if (S.mode === 'sample') { S.mode = 'idle'; S.interim = ''; }
  }

  async function playSample() {
    resetAll();
    const run = ++sampleRun;
    S.safe = 'yes';
    S.mode = 'sample';
    goTo('listen');
    startClock();
    await opener();
    for (const line of U.sampleScript(new Date())) {
      await wait(reducedMotion ? 300 : 700);
      if (run !== sampleRun) return;
      const step = reducedMotion ? line.length : 2;
      for (let i = step; i < line.length + step; i += step) {
        S.interim = line.slice(0, i);
        updateHeard();
        await wait(26);
        if (run !== sampleRun) return;
      }
      S.interim = '';
      await addUser(line);
      if (run !== sampleRun) return;
    }
    S.mode = 'idle';
    if (S.screen === 'listen') updateListen();
    toast('Sample finished. Tap Done to see what it understood.');
  }

  function opener() {
    if (S.convo.length) return Promise.resolve();
    return assistantSays(U.OPENER);
  }

  /* ---------- Rendering helpers ---------- */

  const icon = {
    mic: '<svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
    cam: '<svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
    back: '<svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><path d="M15 18l-6-6 6-6"/></svg>',
    tick: '<svg viewBox="0 0 24 24" aria-hidden="true" class="ico ico-tick"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    chevDown: '<svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><path d="M6 9l6 6 6-6"/></svg>',
    chevUp: '<svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><path d="M6 15l6-6 6 6"/></svg>',
    send: '<svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><path d="M5 12h13M13 6l6 6-6 6"/></svg>',
    image: '<svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-8 8"/></svg>',
    house: '<svg viewBox="0 0 72 72" aria-hidden="true" class="house"><path d="M10 34L36 14l26 20"/><path d="M16 30v30h40V30"/><rect x="28" y="40" width="10" height="20" class="fill-accent"/><rect x="44" y="40" width="8" height="8"/><path d="M50 16v8"/><rect x="47" y="12" width="6" height="5" class="fill-accent"/></svg>',
    houseDone: '<svg viewBox="0 0 96 80" aria-hidden="true" class="house"><path d="M18 40L48 16l30 24"/><path d="M24 35v35h48V35"/><rect x="42" y="48" width="12" height="22" class="fill-accent"/><circle cx="74" cy="20" r="13" class="fill-white"/><path d="M68 20l4 4 8-8"/></svg>'
  };

  function radio(group, value, label, current) {
    const on = current === value;
    return '<button type="button" role="radio" aria-checked="' + on + '" class="choice' + (on ? ' is-on' : '') +
      '" data-act="pick" data-group="' + group + '" data-value="' + value + '">' + esc(label) +
      '<span class="dot" aria-hidden="true"><span></span></span></button>';
  }

  function topBar(backTo, progress) {
    return '<div class="bar">' +
      (backTo ? '<button type="button" class="icon-btn" data-act="go" data-to="' + backTo + '" aria-label="Back">' + icon.back + '</button>' : '<span></span>') +
      '<button type="button" class="pill-btn" data-act="exit">Exit claim</button></div>' +
      '<div class="progress" aria-hidden="true"><span style="width:' + progress + '%"></span></div>';
  }

  function photos() {
    const spoken = S.analysis.photos.map((p, i) => ({ label: p.label, url: S.photoUrls[i], index: i }));
    return spoken.concat(S.extraPhotos.map((p) => ({ label: p.label, url: p.url, index: null })));
  }

  function photoTile(p, n, size) {
    const label = 'Photo ' + n + ' · ' + p.label;
    const img = p.url ? '<img src="' + esc(p.url) + '" alt="' + esc(label) + '">' : icon.image;
    const inner = img + '<span class="tile-label">' + esc(p.label) + '</span>';
    if (p.index == null) return '<div class="tile tile-' + size + (p.url ? ' has-img' : '') + '">' + inner + '</div>';
    // A spoken "photo" is a placeholder until a real picture is attached.
    return '<label class="tile tile-' + size + (p.url ? ' has-img' : '') + '" title="' + (p.url ? esc(label) : 'Add the picture') + '">' + inner +
      '<input type="file" accept="image/*" capture="environment" class="visually-hidden" data-photo="' + p.index + '" aria-label="Attach a picture for ' + esc(label) + '"></label>';
  }

  /* ---------- Screens ---------- */

  const SCREENS = {
    start() {
      return '<div class="scr">' +
        '<div class="bar bar-brand"><span class="brand">Home claims</span><span class="demo-badge">Demo</span></div>' +
        '<div class="hero-card"><div><h2 class="scr-h" tabindex="-1">Tell us what happened</h2><p>Talk it through. We’ll fill in the form.</p></div>' + icon.house + '</div>' +
        '<div class="pad stack">' +
          '<p class="q-center" id="safe-q">First, is everyone safe?</p>' +
          '<div class="row2" role="radiogroup" aria-labelledby="safe-q">' + radio('safe', 'yes', 'Yes', S.safe) + radio('safe', 'help', 'I need help', S.safe) + '</div>' +
          (S.safe === 'help' ? '<div class="note" role="alert">If anyone is in danger, call <a href="tel:000"><b>000</b></a>. For storm or flood help, call the SES on <a href="tel:132500"><b>132 500</b></a>. Your claim can wait. We’ll be right here.</div>' : '') +
          '<div class="card stack">' +
            '<h3 class="card-h">Make a claim</h3>' +
            '<p class="muted">Walk to where the damage is and tell us about it, like you’d tell a friend. Say “photo” to take a picture. You’ll check everything before anything is sent.</p>' +
            '<hr>' +
            '<button type="button" class="btn btn-primary" data-act="talk">' + icon.mic + (canTalk ? 'Start talking' : 'Start') + '</button>' +
            '<button type="button" class="btn btn-quiet" data-act="sample">Watch a sample walk-through</button>' +
            '<button type="button" class="link-btn" data-act="type">Prefer to type?</button>' +
          '</div>' +
        '</div></div>';
    },

    listen() {
      return '<div class="scr scr-listen">' +
        '<div class="bar"><div class="status"><span id="status-dot" class="status-dot"></span><span id="status-label"></span> · <span id="clock">' + clock(elapsed()) + '</span></div>' +
        '<button type="button" class="pill-btn" data-act="exit">Exit claim</button></div>' +
        '<div class="progress" aria-hidden="true"><span style="width:40%"></span></div>' +
        '<div class="pad stack listen-body">' +
          '<div class="ask"><p class="eyebrow-sm">Just talk, I’m listening</p><h2 id="prompt" class="prompt scr-h" tabindex="-1" aria-live="polite"></h2></div>' +
          '<div class="card heard"><p class="label-sm">You’re saying</p><div id="heard"></div></div>' +
          '<div><div class="row-between"><p class="label">Filling in your claim</p><p id="chip-count" class="label-sm"></p></div><div id="chips" class="chips"></div></div>' +
          '<div id="photos" class="photos"></div>' +
        '</div>' +
        '<div class="listen-foot"><div class="dock">' +
          '<label class="round-btn" title="Take a photo">' + icon.cam + '<span class="visually-hidden">Take a photo</span><input type="file" accept="image/*" capture="environment" class="visually-hidden" data-photo="new"></label>' +
          '<button type="button" id="mic-btn" class="mic-btn" data-act="mic"><span class="wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>' + icon.mic + '</button>' +
          '<button type="button" class="done-btn" data-act="go" data-to="summary">Done</button>' +
        '</div>' +
        '<form class="type-row" data-form="say"><label for="say-input" class="visually-hidden">Type what happened</label>' +
          '<input id="say-input" type="text" autocomplete="off" placeholder="Or type here…" enterkeyhint="send">' +
          '<button type="submit" class="send-btn" aria-label="Send">' + icon.send + '</button></form></div>' +
      '</div>';
    },

    summary() {
      const st = S.analysis;
      const urgent = st.urgent ? st.urgent.value : S.urgentPick;
      const youSaid = (q) => q && q.text ? 'You said “' + q.text + '”' : '';
      const answers = [
        { q: 'Is this claim for your home, contents or both?', a: st.claimFor, ask: 'items' },
        { q: 'When did the event happen?', a: st.when && U.longDate(st.when.date), note: st.when && youSaid(st.when.quote), ask: 'when' },
        { q: 'What best describes what happened?', a: st.cause && st.cause.label, ask: 'cause' },
        { q: 'Do you know the specific cause of the damage?', a: st.specific, ask: 'cause' },
        { q: 'Which rooms or areas have been affected?', a: st.areas.map((x) => x.name).join(', '), ask: 'area' },
        { q: 'Tell us more about the event', a: st.turns ? 'Written for you, below' : null, ask: 'open' }
      ];
      const minutes = elapsed();
      const said = S.convo.filter((t) => t.who === 'you').length;

      const answerRows = answers.map((x) =>
        '<li class="answer">' + (x.a ? icon.tick : '<span class="ico-gap" aria-hidden="true"></span>') +
        '<div><p class="answer-q">' + esc(x.q) + '</p>' +
        (x.a ? '<p class="answer-a">' + esc(x.a) + '</p>' + (x.note ? '<p class="answer-note">' + esc(x.note) + '</p>' : '')
             : '<p class="answer-a is-missing">Not heard yet · <button type="button" class="link-btn inline" data-act="fix" data-ask="' + x.ask + '">Tell us</button></p>') +
        '</div></li>').join('');

      const storyHtml = U.story(st).map((s) => s.missing ? '<mark class="gap">' + esc(s.text) + '</mark>' : esc(s.text)).join('');

      const events = [];
      if (st.when) events.push({ t: U.shortDate(st.when.date) + (st.when.part ? ' · ' + st.when.part : ''), d: (st.cause ? st.cause.label.split(' or ')[0] : 'It happens') + '. ' + (st.items[0] ? st.items[0].name + ' ' + (st.items[0].details[0] || 'damaged') + '.' : '') });
      if (st.repeat && !st.repeat.none) events.push({ t: st.repeat.dates.length ? U.dayList(st.repeat.dates) : 'Since then', d: 'Happens again.' });
      events.push({ t: 'Today', d: 'You talked us through it' + (photos().length ? ' and took ' + photos().length + ' photo' + (photos().length > 1 ? 's' : '') : '') + '.', now: true });

      const damage = st.items.map((it, i) => {
        const open = S.openItem === i;
        const q = it.quotes[0];
        return '<li class="acc' + (open ? ' is-open' : '') + '">' +
          '<button type="button" class="acc-head" data-act="acc" data-i="' + i + '" aria-expanded="' + open + '">' +
            '<span><span class="acc-name">' + esc(it.name) + '</span><span class="acc-detail">' + esc(it.details.join(', ') + (it.size ? ' · about ' + it.size + ' m' : '') + (it.area ? ' · ' + it.area.toLowerCase() : '')) + '</span></span>' +
            (open ? icon.chevUp : icon.chevDown) + '</button>' +
          (open ? '<div class="acc-body"><p class="quote"><span class="muted">You said:</span> “' + esc(it.quotes.map((x) => x.text).join(' … ')) + '”</p>' +
            '<div class="acc-links"><button type="button" class="link-btn" data-act="see" data-turn="' + q.turn + '">See in transcript</button>' +
            '<button type="button" class="link-btn" data-act="fix" data-ask="fix">Fix by talking</button></div></div>' : '') +
          '</li>';
      }).join('');

      const ps = photos();
      return '<div class="scr">' + topBar('listen', 80) +
        '<div class="pad stack-l">' +
          '<div class="center stack-s"><h2 class="scr-h title" tabindex="-1">Here’s what we heard</h2>' +
          '<p>' + (said ? 'From ' + (minutes >= 60 ? Math.floor(minutes / 60) + ' min ' : '') + (minutes % 60) + ' sec of you talking, we’ve answered the claim questions for you. Check them over.' : 'You haven’t told us anything yet. Go back and just start talking.') + '</p></div>' +
          '<ul class="card answers">' + answerRows + '</ul>' +

          (urgent == null ?
            '<div class="stack-s"><p class="eyebrow-sm center">One thing we didn’t hear</p>' +
            '<p class="q-big center" id="urgent-q">Do you need urgent help to stop more damage or make your home safe?</p>' +
            '<div class="stack-s" role="radiogroup" aria-labelledby="urgent-q">' + radio('urgent', 'yes', 'Yes', null) + radio('urgent', 'no', 'No', null) + '</div></div>'
          : '<div class="note">' + (urgent ? 'We’ll arrange a builder or restorer for urgent temporary repairs as soon as you lodge.' : 'You don’t need urgent temporary repairs right now. You can change this any time.') +
            (st.urgent ? '' : ' <button type="button" class="link-btn inline" data-act="pick" data-group="urgent" data-value="">Change</button>') + '</div>') +

          '<div class="story"><p class="label-sm">Tell us more about the event</p><h3 class="card-h">Written for you, from your words</h3><p>' + storyHtml + '</p></div>' +

          '<div class="card"><h3 class="card-h">Key events</h3><ol class="timeline">' + events.map((e) =>
            '<li class="' + (e.now ? 'is-now' : '') + '"><span class="tl-dot"></span><div><p class="label-sm">' + esc(e.t) + '</p><p>' + esc(e.d) + '</p></div></li>').join('') + '</ol></div>' +

          (st.items.length ? '<div class="stack-s"><h3 class="card-h">What’s damaged</h3><ul class="accs">' + damage + '</ul></div>' : '') +

          '<div class="photos">' + ps.map((p, i) => photoTile(p, i + 1, 'l')).join('') +
            '<label class="tile tile-l tile-add">+ Add photo<input type="file" accept="image/*" capture="environment" class="visually-hidden" data-photo="new"></label></div>' +

          '<div class="stack-s">' +
            '<button type="button" class="btn btn-primary" data-act="lodge"' + (urgent == null || !said ? ' disabled' : '') + '>Lodge my claim</button>' +
            (urgent == null && said ? '<p class="small center muted">Answer the urgent help question first.</p>' : '') +
            '<div class="row2"><button type="button" class="btn btn-outline" data-act="go" data-to="transcript">View transcript</button><button type="button" class="btn btn-outline" data-act="fix" data-ask="more">Add more</button></div>' +
            '<p class="small center">Nothing is sent until you tap lodge.</p>' +
          '</div>' +
        '</div></div>';
    },

    transcript() {
      const ev = U.evidence(S.analysis);
      const rows = S.convo.map((t) => {
        const you = t.who === 'you';
        const ps = S.analysis.photos.filter((p) => p.turn === t.id);
        return '<li class="tr-row' + (t.id === S.focusTurn ? ' is-focus' : '') + '" id="turn-' + t.id + '">' +
          '<span class="tr-at">' + clock(t.at) + '</span>' +
          '<div><p class="tr-who' + (you ? '' : ' is-ai') + '">' + (you ? 'You' : 'Claims assistant') + '</p>' +
          '<p class="tr-text' + (you ? '' : ' is-ai') + '">' + (you && S.highlight ? highlight(t.text, ev[t.id] || []) : esc(t.text)) + '</p>' +
          ps.map((p) => '<span class="tr-photo">' + icon.image + 'Photo · ' + esc(p.label) + '</span>').join('') +
          '</div></li>';
      }).join('');
      const first = S.convo[0];
      return '<div class="scr">' + topBar('summary', 80) +
        '<div class="pad stack-l">' +
          '<div class="center stack-s"><h2 class="scr-h title" tabindex="-1">Your words</h2><p>' + esc(new Date(S.t0 || Date.now()).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })) + ' · ' + clock(elapsed()) + (S.analysis.areas[0] ? ' · ' + esc(S.analysis.areas[0].name) : '') + '</p></div>' +
          '<button type="button" class="toggle" role="switch" aria-checked="' + S.highlight + '" data-act="hl"><span class="switch-track" aria-hidden="true"><span class="switch-knob"></span></span>' +
          '<span><b>Show what went into your claim</b><br><span class="muted">So you can see nothing was made up.</span></span></button>' +
          (first ? '<ol class="transcript">' + rows + '</ol>' : '<p class="center muted">Nothing said yet.</p>') +
          '<div class="note">This transcript is saved with your claim. Your claims team reads your words exactly as you said them.</div>' +
          '<button type="button" class="btn btn-primary" data-act="go" data-to="summary">Back to summary</button>' +
        '</div></div>';
    },

    done() {
      const st = S.analysis;
      const tips = [];
      if (st.flags.electrics) tips.push('don’t use the light fitting while water is near it');
      if (st.mitigation.some((m) => /bucket/i.test(m.text))) tips.push('keep emptying the bucket');
      if (!tips.length) tips.push('take photos of anything else you notice');
      return '<div class="scr">' +
        '<div class="hero-card hero-done">' + icon.houseDone + '<h2 class="scr-h title" tabindex="-1">Your claim is ready</h2><p>In a real claim, this is where it’s lodged. <b>In this demo, nothing has left your browser.</b></p></div>' +
        '<div class="pad stack">' +
          '<div class="card stack"><h3 class="card-h">What happens next</h3><ol class="next">' +
            '<li>A claims specialist reads your summary and transcript. <b>You won’t need to tell the story again.</b></li>' +
            '<li>They’ll be in touch to arrange an assessment' + (st.urgent && st.urgent.value || S.urgentPick ? ', and send someone for urgent repairs first.' : '.') + '</li>' +
            '<li>Keep receipts for anything you spend to stop more damage, like a tarp or an emergency roofer.</li>' +
          '</ol></div>' +
          '<div class="note"><b>Until then:</b> ' + esc(tips.join(', and ')) + '.</div>' +
          '<button type="button" class="btn btn-primary" data-act="restart">Start over</button>' +
          '<button type="button" class="link-btn" data-act="go" data-to="transcript">See your words</button>' +
        '</div></div>';
    }
  };

  function highlight(text, spans) {
    const ranges = [];
    spans.forEach((s) => {
      const i = text.indexOf(s);
      if (i >= 0) ranges.push([i, i + s.length]);
    });
    ranges.sort((a, b) => a[0] - b[0]);
    let out = '';
    let pos = 0;
    ranges.forEach(([a, b]) => {
      if (b <= pos) return;
      a = Math.max(a, pos);
      out += esc(text.slice(pos, a)) + '<mark>' + esc(text.slice(a, b)) + '</mark>';
      pos = b;
    });
    return out + esc(text.slice(pos));
  }

  /* ---------- Live parts of the listen screen ---------- */

  function updateListen() {
    if (S.screen !== 'listen') return;
    const last = [...S.convo].reverse().find((t) => t.who === 'assistant');
    const prompt = $('#prompt');
    const text = last ? last.text : U.OPENER.text;
    if (prompt && prompt.textContent !== text) {
      prompt.textContent = text;
      prompt.classList.remove('pop'); void prompt.offsetWidth; prompt.classList.add('pop');
    }

    const label = { mic: 'Listening', sample: 'Playing sample', idle: S.convo.length > 1 ? 'Paused' : 'Ready' }[S.mode];
    $('#status-label').textContent = label;
    $('#status-dot').className = 'status-dot' + (S.mode === 'idle' ? '' : ' is-live');
    const mic = $('#mic-btn');
    mic.classList.toggle('is-live', S.mode !== 'idle');
    mic.setAttribute('aria-label', S.mode === 'mic' ? 'Pause listening' : S.mode === 'sample' ? 'Stop the sample' : (canTalk ? 'Start listening' : 'Type instead'));

    const chips = U.facts(S.analysis).filter((f) => !f.internal);
    $('#chip-count').textContent = chips.length + (chips.length === 1 ? ' detail' : ' details');
    $('#chips').innerHTML = chips.length ? chips.map((f) =>
      '<span class="chip' + (S.fresh.has(f.key) ? ' is-fresh' : '') + '"><span class="muted">' + esc(f.label) + '</span> <b>' + esc(f.value) + '</b></span>').join('')
      : '<span class="chip chip-empty">Details appear here as you talk</span>';

    const ps = photos();
    $('#photos').innerHTML = ps.slice(-3).map((p, i) => photoTile(p, ps.length - Math.min(3, ps.length) + i + 1, 's')).join('') +
      '<div class="tile tile-s tile-hint">Say “photo”</div>';
    updateHeard();
  }

  function updateHeard() {
    const el = $('#heard');
    if (!el) return;
    const said = S.convo.filter((t) => t.who === 'you').slice(S.interim ? -2 : -3);
    const lines = said.map((t, i) => '<p class="heard-line' + (!S.interim && i === said.length - 1 ? ' is-last' : '') + '">' + esc(t.text) + '</p>');
    if (S.interim) lines.push('<p class="heard-line is-last is-interim">' + esc(S.interim) + '</p>');
    el.innerHTML = lines.length ? lines.join('') : '<p class="heard-line muted">' + (canTalk ? 'Tap the big button and start talking.' : 'Type below, or play the sample.') + '</p>';
  }

  /* ---------- Thinking-out-loud panel ---------- */

  function renderLog() {
    const el = $('#log');
    if (!S.log.length) {
      el.innerHTML = '<li class="log-empty">Start talking, or play the sample, and you’ll see its working here.</li>';
      return;
    }
    el.innerHTML = S.log.slice(0, 40).map((f) =>
      '<li class="log-item' + (f.internal ? ' is-care' : '') + '">' +
      (f.quote && f.quote.text ? '<p class="log-q">Heard “' + esc(f.quote.text) + '”</p>' : '') +
      '<p class="log-a"><span aria-hidden="true">→</span> ' + esc(f.label) + ': <b>' + esc(f.value) + '</b></p></li>').join('');
  }

  /* ---------- Navigation & events ---------- */

  function goTo(screen, opts) {
    S.screen = screen;
    if (screen !== 'listen') { stopMic(); }
    screenEl.innerHTML = SCREENS[screen]();
    screenEl.scrollTop = 0;
    if (screen === 'listen') updateListen();
    if (screen === 'transcript' && S.focusTurn) {
      const row = $('#turn-' + S.focusTurn);
      if (row) row.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' });
    }
    if (!opts || opts.focus !== false) {
      const h = $('.scr-h', screenEl);
      if (h) h.focus({ preventScroll: true });
    }
  }

  function rerender() {
    const top = screenEl.scrollTop;
    screenEl.innerHTML = SCREENS[S.screen]();
    if (S.screen === 'listen') updateListen();
    screenEl.scrollTop = top;
  }

  let toastTimer = null;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('is-on'), 4200);
  }

  const ACTIONS = {
    pick(el) {
      if (el.dataset.group === 'safe') S.safe = el.dataset.value;
      if (el.dataset.group === 'urgent') S.urgentPick = el.dataset.value === '' ? null : el.dataset.value === 'yes';
      rerender();
      const again = $('[data-group="' + el.dataset.group + '"][data-value="' + el.dataset.value + '"]', screenEl);
      if (again) again.focus();
    },
    async talk() { goTo('listen'); await opener(); updateListen(); startMic(); },
    async type() { goTo('listen'); await opener(); updateListen(); $('#say-input').focus(); },
    sample() { playSample(); },
    restart() { resetAll(); goTo('start'); },
    exit() { resetAll(); goTo('start'); },
    go(el) { if (S.mode === 'sample' && el.dataset.to !== 'listen') stopSample(); goTo(el.dataset.to); },
    mic() {
      if (S.mode === 'mic') stopMic();
      else if (S.mode === 'sample') { stopSample(); updateListen(); }
      else startMic();
    },
    acc(el) { const i = +el.dataset.i; S.openItem = S.openItem === i ? -1 : i; rerender(); },
    see(el) { S.focusTurn = +el.dataset.turn; goTo('transcript'); },
    hl() { S.highlight = !S.highlight; rerender(); },
    lodge() { stopMic(); goTo('done'); },
    fix(el) {
      const ask = el.dataset.ask;
      const text = {
        fix: 'What should we change? Just say it, like “actually, it was Thursday”.',
        more: 'What else should we know?',
        when: 'When did this start?', cause: 'What do you think caused it?',
        area: 'Which room or area is it in?', items: 'What’s been damaged?',
        open: U.OPENER.text
      }[ask] || 'What else should we know?';
      goTo('listen');
      assistantSays({ key: ask === 'fix' || ask === 'more' ? ask : 'retry-' + ask, text });
      updateListen();
      if (canTalk) startMic(); else $('#say-input').focus();
    }
  };

  screenEl.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    ACTIONS[el.dataset.act](el, e);
  });

  screenEl.addEventListener('submit', (e) => {
    if (!e.target.matches('[data-form="say"]')) return;
    e.preventDefault();
    const input = $('#say-input');
    const text = input.value;
    input.value = '';
    if (S.mode === 'sample') stopSample();
    if (!S.convo.length) assistantSays(U.OPENER);
    addUser(text);
    input.focus();
  });

  screenEl.addEventListener('change', (e) => {
    const input = e.target.closest('input[data-photo]');
    if (!input || !input.files || !input.files[0]) return;
    const url = URL.createObjectURL(input.files[0]);
    if (input.dataset.photo === 'new') {
      const lastItem = S.analysis.items[S.analysis.items.length - 1];
      S.extraPhotos.push({ label: lastItem ? lastItem.name : 'Photo', url });
    } else {
      const i = +input.dataset.photo;
      if (S.photoUrls[i]) URL.revokeObjectURL(S.photoUrls[i]);
      S.photoUrls[i] = url;
    }
    rerender();
  });

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-global]');
    if (!el) return;
    if (el.dataset.global === 'sample') {
      playSample();
      if (window.innerWidth < 900) $('#demo').scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
    }
    if (el.dataset.global === 'restart') { resetAll(); goTo('start'); }
  });

  const speakToggle = $('#speak-toggle');
  if (canSpeak) {
    speakToggle.addEventListener('change', () => {
      S.speak = speakToggle.checked;
      if (!S.speak) window.speechSynthesis.cancel();
    });
  } else {
    speakToggle.disabled = true;
    speakToggle.closest('label').classList.add('is-disabled');
  }

  $('#support-note').textContent = canTalk
    ? 'Your browser can listen. Tap “Start talking” on the phone and allow the microphone.'
    : 'This browser can’t do speech-to-text, so type into the phone instead, or play the sample. Chrome, Edge and Safari can listen.';

  goTo('start', { focus: false });
})();
