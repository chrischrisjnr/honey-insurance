/*
 * Talk it through: the "understanding" engine.
 *
 * Turns what someone says out loud ("we had that massive storm Friday night,
 * the twentieth...") into the answers a claim form needs, and decides what the
 * assistant should say next. Every fact keeps the exact words it came from, so
 * nothing is ever made up.
 *
 * Deliberately small and rule-based: it runs in the browser, needs no server,
 * and sends nothing anywhere. The point of the experiment is that the human
 * part is design, not horsepower.
 *
 * Works as a browser global (window.Understand) and as a Node module (tests).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Understand = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- Dates ---------- */

  const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const WD_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
    'September', 'October', 'November', 'December'];

  const BASE_ORD = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth',
    'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth',
    'seventeenth', 'eighteenth', 'nineteenth'];
  const ORDINALS = BASE_ORD.concat(['twentieth'], BASE_ORD.slice(0, 9).map((o) => 'twenty-' + o),
    ['thirtieth', 'thirty-first']);

  const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|' +
    'sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  const ORD_RE = ORDINALS.slice().sort((a, b) => b.length - a.length)
    .map((o) => o.replace('-', '[- ]')).join('|');
  const NUM_WORDS = { a: 1, one: 1, 'a couple of': 2, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };

  const DATE_TOKENS = [
    { type: 'dm', re: new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?' + MONTH_RE + '\\b', 'gi') },
    { type: 'md', re: new RegExp('\\b' + MONTH_RE + '\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\b', 'gi') },
    { type: 'dnum', re: /\bthe\s+(\d{1,2})(?:st|nd|rd|th)\b/gi },
    { type: 'dword', re: new RegExp('\\bthe\\s+(' + ORD_RE + ')\\b(?!\\s+(?:floor|storey|time|room|bedroom|one|lot))', 'gi') },
    { type: 'wd', re: /\b(?:(last|this|on|that)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)s?(?:\s+(night|morning|afternoon|evening|arvo))?\b/gi },
    { type: 'rel', re: /\b(yesterday|last night|this morning|this afternoon|this evening|tonight|today)\b/gi },
    { type: 'ago', re: /\b(\d+|a couple of|a|one|two|three|four|five|six|seven)\s+(days?|weeks?)\s+ago\b/gi },
    { type: 'lastweek', re: /\blast week\b/gi }
  ];

  function atNoon(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12); }
  function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function monthIndex(s) {
    return ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
      .indexOf(s.slice(0, 3).toLowerCase());
  }
  function ordinalValue(word) {
    return ORDINALS.indexOf(word.toLowerCase().replace(/\s+/, '-')) + 1;
  }

  function readToken(type, m) {
    switch (type) {
      case 'dm': return { day: +m[1], month: monthIndex(m[2]) };
      case 'md': return { day: +m[2], month: monthIndex(m[1]) };
      case 'dnum': return { day: +m[1] };
      case 'dword': return { day: ordinalValue(m[1]) };
      case 'wd': return {
        wd: WEEKDAYS.indexOf(m[2].toLowerCase()),
        mod: m[1] && m[1].toLowerCase(),
        part: m[3] && (m[3].toLowerCase() === 'arvo' ? 'afternoon' : m[3].toLowerCase())
      };
      case 'rel': {
        const r = m[1].toLowerCase();
        const part = { 'last night': 'night', tonight: 'night', 'this morning': 'morning',
          'this afternoon': 'afternoon', 'this evening': 'evening' }[r];
        return { rel: r, part };
      }
      case 'ago': {
        const n = /^\d+$/.test(m[1]) ? +m[1] : NUM_WORDS[m[1].toLowerCase()];
        return { ago: /^week/i.test(m[2]) ? n * 7 : n };
      }
      case 'lastweek': return { ago: 7 };
      default: return {};
    }
  }

  function resolveDate(g, now) {
    const today = atNoon(now);
    if (g.month != null && g.month >= 0 && g.day) {
      const d = new Date(today.getFullYear(), g.month, g.day, 12);
      if (d > today) d.setFullYear(d.getFullYear() - 1);
      return d;
    }
    if (g.day) {
      // "Friday the twentieth": the most recent 20th, preferring one that was a Friday.
      let fallback = null;
      for (let i = 0; i <= 120; i++) {
        const d = addDays(today, -i);
        if (d.getDate() !== g.day) continue;
        if (g.wd == null || d.getDay() === g.wd) return d;
        if (!fallback) fallback = d;
      }
      return fallback;
    }
    if (g.wd != null) {
      let diff = (today.getDay() - g.wd + 7) % 7;
      if (diff === 0 && g.mod === 'last') diff = 7;
      return addDays(today, -diff);
    }
    if (g.rel) return (g.rel === 'yesterday' || g.rel === 'last night') ? addDays(today, -1) : today;
    if (g.ago != null) return addDays(today, -g.ago);
    return null;
  }

  /** Every date mentioned in a piece of text, resolved against `now`. */
  function parseDates(text, now) {
    let tokens = [];
    for (const { type, re } of DATE_TOKENS) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text))) {
        tokens.push(Object.assign({ start: m.index, end: m.index + m[0].length }, readToken(type, m)));
      }
    }
    // Keep the longest of any overlapping matches, then read them left to right.
    tokens.sort((a, b) => (b.end - b.start) - (a.end - a.start));
    const kept = [];
    for (const t of tokens) if (!kept.some((k) => t.start < k.end && k.start < t.end)) kept.push(t);
    tokens = kept.sort((a, b) => a.start - b.start);

    // "Friday night, the twentieth" is one date said in two pieces.
    const groups = [];
    for (const t of tokens) {
      const last = groups[groups.length - 1];
      if (last && /^[\s,]*(?:on\s+)?$/i.test(text.slice(last.end, t.start))) {
        for (const k of ['day', 'month', 'wd', 'mod', 'part', 'rel', 'ago']) if (t[k] != null && last[k] == null) last[k] = t[k];
        last.end = t.end;
      } else groups.push(Object.assign({}, t));
    }
    return groups.map((g) => ({
      date: resolveDate(g, now), part: g.part || null, phrase: text.slice(g.start, g.end).trim()
    })).filter((g) => g.date);
  }

  function shortDate(d) { return WD_SHORT[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()].slice(0, 3); }
  function longDate(d) {
    return WEEKDAYS[d.getDay()][0].toUpperCase() + WEEKDAYS[d.getDay()].slice(1) + ' ' +
      d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }
  function dayList(dates, long) {
    const ds = dates.slice().sort((a, b) => a - b);
    if (!ds.length) return '';
    const mon = (d) => long ? MONTHS[d.getMonth()] : MONTHS[d.getMonth()].slice(0, 3);
    const and = long ? ' and ' : ' & ';
    const sameMonth = ds.every((d) => d.getMonth() === ds[0].getMonth());
    if (sameMonth) return ds.map((d) => d.getDate()).join(and) + ' ' + mon(ds[0]);
    return ds.map((d) => d.getDate() + ' ' + mon(d)).join(and);
  }

  /* ---------- What things are called ---------- */

  const AREAS = [
    [/\b(living room|lounge room|living area|family room|rumpus(?: room)?|lounge)\b(?!\s+suite)/, 'Living area'],
    [/\bkitchen\b/, 'Kitchen'],
    [/\b(main bedroom|master bedroom|bedroom|kids'? room|nursery|spare room)\b/, 'Bedroom'],
    [/\b(bathroom|ensuite|en-suite|toilet)\b/, 'Bathroom'],
    [/\blaundry\b/, 'Laundry'],
    [/\bgarage\b/, 'Garage'],
    [/\b(hallway|hall|entry)\b/, 'Hallway'],
    [/\bdining(?: room)?\b/, 'Dining room'],
    [/\b(study|home office)\b/, 'Study'],
    [/\b(roof space|attic|ceiling space)\b/, 'Roof space'],
    [/\b(back ?yard|front ?yard|yard|garden|outside|deck|patio|driveway)\b/, 'Outside']
  ];

  const ITEMS = [
    { key: 'ceiling', name: 'Ceiling', re: /\bceilings?\b(?!\s+space)/ },
    { key: 'light', name: 'Light fitting', re: /\b(?:down ?lights?|light fittings?|ceiling lights?|lights?)\b(?!\s+rain)/ },
    { key: 'carpet', name: 'Carpet', re: /\b(?:carpets?|rugs?)\b/ },
    { key: 'floor', name: 'Floor', re: /\b(?:floor ?boards?|floors?|floor tiles)\b/ },
    { key: 'walls', name: 'Walls', re: /\b(?:walls?|plaster ?board|gyprock)\b/, plural: true },
    { key: 'window', name: 'Window', re: /\b(?:windows?|glass)\b/ },
    { key: 'door', name: 'Door', re: /\bdoors?\b/ },
    { key: 'roof', name: 'Roof', re: /\b(?:roof|gutters?|roof tiles?)\b(?!\s+space)/ },
    { key: 'fence', name: 'Fence', re: /\bfences?\b/ },
    { key: 'cabinets', name: 'Cabinets', re: /\b(?:cabinets?|cupboards?|bench ?tops?)\b/, plural: true },
    { key: 'tv', name: 'TV', re: /\b(?:tv|telly|television)\b/, contents: true },
    { key: 'couch', name: 'Couch', re: /\b(?:couch|sofa|lounge suite)\b/, contents: true },
    { key: 'bed', name: 'Bed', re: /\b(?:bed|mattress)\b/, contents: true },
    { key: 'electronics', name: 'Electronics', re: /\b(?:laptop|computer|speakers?|playstation|xbox)\b/, contents: true, plural: true },
    { key: 'clothes', name: 'Clothes', re: /\b(?:clothes|clothing)\b/, contents: true, plural: true },
    { key: 'fridge', name: 'Fridge', re: /\b(?:fridge|freezer)\b/, contents: true },
    { key: 'furniture', name: 'Furniture', re: /\b(?:furniture|table|chairs?|bookshelf|shelves)\b/, contents: true }
  ];

  const DESCRIPTORS = [
    [/\b(?:coming|came|getting|got|pouring|poured) (?:in|through)\b|\bwater (?:in|through|inside)\b/, 'letting water through'],
    [/\bstain/, 'stained'],
    [/\bbubbl/, 'bubbling'],
    [/\bsoak/, 'soaked'],
    [/\b(?:wet|damp|sodden)\b/, 'wet'],
    [/\bdrip/, 'dripping'],
    [/\bleak/, 'leaking'],
    [/\bcrack/, 'cracked'],
    [/\b(?:broken|smash|shatter)|\bbroke\b(?!\s+in)/, 'broken'],
    [/\b(?:mould|mold)/, 'mouldy'],
    [/\bsag/, 'sagging'],
    [/\b(?:collaps|caved)/, 'collapsed'],
    [/\b(?:burnt|burned|scorch|melt)/, 'burnt'],
    [/\b(?:swell|swollen|warp)/, 'swollen'],
    [/\bdent/, 'dented'],
    [/\b(?:stolen|missing|taken)\b/, 'missing'],
    [/\b(?:ruin|destroy|wrecked|stuffed)/, 'ruined'],
    [/\bpeel/, 'peeling'],
    [/\bflooded\b/, 'flooded']
  ];
  const SIZE_RE = /\b(?:about|maybe|around|roughly|nearly|almost|over)?\s*(half a|a|one|two|three|four|five|\d+(?:\.\d+)?)\s*(?:metres?|meters?|m)\b/;
  const SIZE_WORDS = { 'half a': 0.5, a: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };

  const CAUSES = [
    { type: 'storm', label: 'Storm or flood', noun: 'a storm', re: /\b(?:storm|hail|wind|gale|cyclone|thunder|lightning|rain|raining|rained|bucket(?:ed|ing) down|pour(?:ed|ing) down|downpour)\b/ },
    { type: 'flood', label: 'Storm or flood', noun: 'flooding', re: /\b(?:flood(?:ing|water|waters)?|flash flood|creek|river|rising water)\b/ },
    { type: 'escape', label: 'Escape of liquid', noun: 'a water leak', re: /\b(?:burst|pipe|plumbing|hot water (?:system|unit|tank)|dishwasher|washing machine|overflow(?:ed|ing)?)\b/ },
    { type: 'fire', label: 'Fire or smoke', noun: 'a fire', re: /\b(?:fire|smoke|flames?)\b/ },
    { type: 'theft', label: 'Theft or break-in', noun: 'a break-in', re: /\b(?:stolen|broke in|break-in|broken into|burglar|burgled|theft|robbed)\b/ },
    { type: 'impact', label: 'Impact', noun: 'an impact', re: /\b(?:tree (?:fell|came down)|branch (?:fell|came down)|fell on|crashed into|car hit|hit by)\b/ },
    { type: 'accident', label: 'Accidental damage', noun: 'an accident', re: /\b(?:dropped|spilled|spilt|knocked (?:over|off)|accident(?:ally)?)\b/ }
  ];
  const SPECIFICS = [
    [/\bhail/, 'Hail'], [/\b(?:wind|gale|cyclone)/, 'Strong wind'], [/\blightning\b/, 'Lightning'],
    [/\b(?:rain|bucket(?:ed|ing) down|pour(?:ed|ing) down|downpour)/, 'Heavy rain'], [/\bstorm\b/, 'Storm'],
    [/\bburst/, 'Burst pipe'], [/\bhot water/, 'Hot water system'], [/\bdishwasher/, 'Dishwasher'],
    [/\bwashing machine/, 'Washing machine'], [/\b(?:creek|river|rising water|flood)/, 'Rising water']
  ];

  const MITIGATION = [
    [/\bbucket/, 'A bucket is catching the water'],
    [/\btowels?\b/, 'Towels are down'],
    [/\btarp/, 'A tarp is over it'],
    [/\b(?:turned|switched) (?:off )?(?:the )?(?:power|electricity|water|mains)(?: off)?\b/, 'The supply has been switched off'],
    [/\bmoved (?:the |everything|all|stuff)/, 'Belongings have been moved out of the way']
  ];
  const HISTORY = [
    [/\b(?:old|older|ageing|aging)\s+roof\b|\broof(?:'s| is)\s+(?:old|older|ageing|aging|getting on)\b/, 'the roof is older'],
    [/\b(?:patched|repaired|fixed|re-?roofed)\b[^.]*\bbefore\b|\bbefore\b[^.]*\b(?:patched|repaired|fixed)\b|\b(?:earlier|previous) repairs\b/, 'there have been earlier repairs']
  ];

  const REPEAT_RE = /\b(?:again|more than once|keeps (?:leaking|happening|coming)|every time it rains|second time|third time)\b/;
  const FEELING_RE = /\b(?:stress(?:ed|ful)?|scared|terrified|panick?(?:ing|ed)?|worried|overwhelm(?:ed|ing)?|freaking out|upset|nightmare|exhausted|devastated|gutted|awful|horrible|can'?t believe)\b/;
  const DANGER_RE = /\b(?:hurt|injur(?:ed|y|ies)|bleeding|fire|smoke|gas leak|smell gas|sparks?|sparking|unsafe|fell through|ceiling (?:has )?(?:collapsed|caved))\b/;
  const ELECTRIC_RE = /\b(?:down ?lights?|light fittings?|lights?|power ?points?|switch ?board|switch|electric(?:al|s|ity)?|wiring|fuse|outlets?|sockets?)\b(?!\s+rain)/;
  const WATER_RE = /\b(?:water|wet|drip|leak|soak)/;
  const URGENT_NO_RE = /\b(?:not urgent|no rush|it'?s contained|under control|nothing urgent|we'?re (?:ok|okay|fine))\b/;
  const URGENT_YES_RE = /\b(?:need (?:urgent |some )?help|emergency|need a tarp|can'?t stay|not safe to stay|need someone|asap|urgent(?:ly)?)\b/;
  const DONE_RE = /\b(?:that'?s (?:everything|it|all)|all done|wrap (?:it )?up|nothing else)\b/;
  const NO_RE = /^\s*(?:no|nope|nah|not really|just (?:the )?once|only once|never)\b/;
  const CORRECTION_RE = /\b(?:actually|sorry|i mean|correction|no wait|scratch that|i got that wrong)\b/;
  const PHOTO_RE = /\b(?:photo|picture|pic|snap)\b/g;

  /* ---------- Reading what was said ---------- */

  function normalise(text) { return String(text).replace(/[‘’]/g, "'").replace(/[“”]/g, '"'); }
  function sentences(text) {
    return (text.match(/[^.!?]+[.!?]*/g) || []).map((s) => s.trim()).filter(Boolean);
  }
  function clauses(sentence) {
    return sentence.split(/[,;]|\s-\s|\b(?:and|but|so|then)\b/i).map((s) => s.trim()).filter((s) => s.length > 1);
  }
  function emptyState() {
    return {
      when: null, cause: null, specifics: [], areas: [], items: [], repeat: null,
      mitigation: [], history: [], urgent: null, photos: [], specificQuote: null,
      flags: { danger: null, electrics: null, feeling: null }, done: false, turns: 0
    };
  }

  /**
   * Read the whole conversation and work out what we know.
   * conversation: [{ id, who: 'you' | 'assistant', text, key? }]
   * Pure: the same words always give the same answers.
   */
  function analyze(conversation, now) {
    now = now || new Date();
    const st = emptyState();
    const itemsByKey = {};
    let lastItem = null;
    let currentArea = null;
    let lastAsked = null;

    const quote = (turn, text) => ({ turn: turn.id, text: text.trim() });

    for (const turn of conversation) {
      if (turn.who === 'assistant') { lastAsked = turn.key || null; continue; }
      st.turns++;
      const text = normalise(turn.text);
      const lower = text.toLowerCase();
      const correcting = CORRECTION_RE.test(lower);

      // Short answers only make sense next to the question they answer.
      if (NO_RE.test(lower)) {
        if (lastAsked === 'repeat' && !st.repeat) st.repeat = { none: true, dates: [], quote: quote(turn, text) };
        if (lastAsked === 'more') st.done = true;
        if (lastAsked === 'urgent' && !st.urgent) st.urgent = { value: false, quote: quote(turn, text) };
      }
      if (DONE_RE.test(lower)) st.done = true;
      if (URGENT_NO_RE.test(lower)) st.urgent = { value: false, quote: quote(turn, text) };
      else if (URGENT_YES_RE.test(lower)) st.urgent = { value: true, quote: quote(turn, text) };

      for (const sentence of sentences(text)) {
        const ls = sentence.toLowerCase();
        const isRepeat = REPEAT_RE.test(ls);
        const dates = parseDates(sentence, now);

        if (isRepeat) {
          if (!st.repeat || st.repeat.none) st.repeat = { none: false, dates: dates.map((d) => d.date), quote: quote(turn, sentence) };
        } else if (dates.length && (!st.when || correcting)) {
          st.when = { date: dates[0].date, part: dates[0].part, quote: quote(turn, dates[0].phrase) };
        }

        // Cause: the first one mentioned, unless they correct themselves.
        if (!st.cause || correcting) {
          let best = null;
          for (const c of CAUSES) {
            const m = c.re.exec(ls);
            if (m && (!best || m.index < best.index)) best = { c, index: m.index, text: m[0] };
          }
          if (best) st.cause = { type: best.c.type, label: best.c.label, noun: best.c.noun, quote: quote(turn, sentence) };
        }
        for (const [re, name] of SPECIFICS) {
          if (re.test(ls) && st.specifics.indexOf(name) < 0) {
            st.specifics.push(name);
            if (name !== 'Storm') st.specificQuote = quote(turn, sentence);
          }
        }

        for (const [re, name] of AREAS) {
          if (!re.test(ls)) continue;
          if (!st.areas.some((a) => a.name === name)) st.areas.push({ name, quote: quote(turn, sentence) });
          if (currentArea !== name) lastItem = null;
          currentArea = name;
        }

        for (const clause of clauses(sentence)) {
          const lc = clause.toLowerCase();
          const descs = isRepeat ? [] : DESCRIPTORS.filter(([re]) => re.test(lc)).map(([, d]) => d);
          const sm = isRepeat ? null : SIZE_RE.exec(lc);
          const size = sm ? (SIZE_WORDS[sm[1]] || parseFloat(sm[1])) : null;
          const found = ITEMS.filter((it) => it.re.test(lc));

          if (found.length) {
            for (const def of found) {
              const item = itemsByKey[def.key] || (itemsByKey[def.key] = {
                key: def.key, name: def.name, plural: !!def.plural, contents: !!def.contents,
                area: currentArea, details: [], size: null, quotes: []
              });
              if (descs.length || size) {
                descs.forEach((d) => { if (item.details.indexOf(d) < 0) item.details.push(d); });
                if (size) item.size = size;
                item.quotes.push(quote(turn, clause));
              }
              lastItem = item;
            }
          } else if ((descs.length || size) && lastItem) {
            // "There's a big brown stain" is about whatever they were just talking about.
            descs.forEach((d) => { if (lastItem.details.indexOf(d) < 0) lastItem.details.push(d); });
            if (size) lastItem.size = size;
            lastItem.quotes.push(quote(turn, clause));
          }

          if (!st.flags.electrics && ELECTRIC_RE.test(lc) && WATER_RE.test(lc)) st.flags.electrics = quote(turn, clause);
        }

        const photoCount = (ls.match(PHOTO_RE) || []).length;
        for (let i = 0; i < photoCount; i++) {
          st.photos.push({ turn: turn.id, label: lastItem ? lastItem.name : (currentArea || 'Damage') });
        }

        for (const [re, line] of MITIGATION) if (re.test(ls) && !st.mitigation.some((m) => m.text === line)) st.mitigation.push({ text: line, quote: quote(turn, sentence) });
        for (const [re, line] of HISTORY) if (re.test(ls) && !st.history.some((h) => h.text === line)) st.history.push({ text: line, quote: quote(turn, sentence) });
        if (!st.flags.feeling && FEELING_RE.test(ls)) st.flags.feeling = quote(turn, sentence);
        if (!st.flags.danger && DANGER_RE.test(ls)) st.flags.danger = quote(turn, sentence);
      }
    }

    st.items = Object.keys(itemsByKey).map((k) => itemsByKey[k]).filter((i) => i.details.length || i.size);
    const building = st.items.some((i) => !i.contents);
    const contents = st.items.some((i) => i.contents);
    st.claimFor = building && contents ? 'Home and contents' : building ? 'Home' : contents ? 'Contents' : null;
    const specific = st.specifics.filter((s) => s !== 'Storm' || st.specifics.length === 1);
    st.specific = specific.length ? specific.join(', ') : null;
    return st;
  }

  /* ---------- Saying it back ---------- */

  function itemDetail(item) {
    const parts = item.details.slice();
    let s = parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : (parts[0] || 'damaged');
    if (item.size) s += ' (about ' + item.size + ' m)';
    return s;
  }

  /** Everything understood so far, as labelled facts with the words they came from. */
  function facts(st) {
    const out = [];
    if (st.when) out.push({ key: 'when', label: 'When', value: shortDate(st.when.date) + (st.when.part ? ' · ' + st.when.part : ''), quote: st.when.quote });
    if (st.cause) out.push({ key: 'cause', label: 'Cause', value: st.cause.label, quote: st.cause.quote });
    if (st.specific) out.push({ key: 'specific', label: 'Specifically', value: st.specific, quote: st.specificQuote || (st.cause && st.cause.quote) });
    st.areas.forEach((a) => out.push({ key: 'area:' + a.name, label: 'Area', value: a.name, quote: a.quote }));
    st.items.forEach((i) => out.push({ key: 'item:' + i.key, label: i.name, value: itemDetail(i), quote: i.quotes[0], detailKey: i.details.join('|') + i.size }));
    if (st.photos.length) out.push({ key: 'photos', label: 'Photos', value: String(st.photos.length), detailKey: st.photos.length });
    if (st.repeat) out.push({ key: 'again', label: 'Again', value: st.repeat.none ? 'No, just once' : (st.repeat.dates.length ? dayList(st.repeat.dates) : 'Yes'), quote: st.repeat.quote });
    st.mitigation.forEach((m) => out.push({ key: 'mit:' + m.text, label: 'Already done', value: m.text, quote: m.quote }));
    st.history.forEach((h) => out.push({ key: 'hist:' + h.text, label: 'History', value: h.text[0].toUpperCase() + h.text.slice(1), quote: h.quote }));
    if (st.urgent) out.push({ key: 'urgent', label: 'Urgent help', value: st.urgent.value ? 'Yes' : 'No', quote: st.urgent.quote });
    if (st.flags.electrics) out.push({ key: 'safety', label: 'Safety', value: 'Water near electrics', quote: st.flags.electrics, internal: true });
    if (st.flags.danger) out.push({ key: 'danger', label: 'Safety', value: 'Possible danger', quote: st.flags.danger, internal: true });
    if (st.flags.feeling) out.push({ key: 'feeling', label: 'Tone', value: 'Sounds stressed, so slow down', quote: st.flags.feeling, internal: true });
    return out;
  }

  /** Every span of the person's words that went into the claim, by turn id. */
  function evidence(st) {
    const by = {};
    const add = (q) => { if (q && q.text) (by[q.turn] = by[q.turn] || []).push(q.text); };
    if (st.when) add(st.when.quote);
    if (st.cause) add(st.cause.quote);
    st.areas.forEach((a) => add(a.quote));
    st.items.forEach((i) => i.quotes.forEach(add));
    if (st.repeat) add(st.repeat.quote);
    st.mitigation.forEach((m) => add(m.quote));
    st.history.forEach((h) => add(h.quote));
    if (st.urgent) add(st.urgent.quote);
    return by;
  }

  const QUESTIONS = [
    { key: 'area', text: 'Where are you standing right now?', missing: (st) => !st.areas.length },
    { key: 'when', text: 'When did this start?', missing: (st) => !st.when },
    { key: 'cause', text: 'What do you think caused it?', missing: (st) => !st.cause },
    { key: 'items', text: 'What can you see that’s damaged?', missing: (st) => !st.items.length },
    { key: 'photo', text: 'Point your camera at the worst of it and say “photo”.', missing: (st) => st.items.length && !st.photos.length },
    { key: 'repeat', text: 'Has it happened more than once?', missing: (st) => !st.repeat },
    { key: 'more', text: 'Anything else in this room, or shall we wrap up?', missing: () => true }
  ];

  function acknowledge(prev, st) {
    if (st.areas.length > prev.areas.length) return 'Okay, the ' + st.areas[st.areas.length - 1].name.toLowerCase() + '.';
    const before = {};
    prev.items.forEach((i) => { before[i.key] = i.details.join('|') + i.size; });
    const changed = st.items.filter((i) => before[i.key] !== i.details.join('|') + i.size);
    if (changed.length) {
      const i = changed[changed.length - 1];
      return 'Noted: ' + i.name.toLowerCase() + ' ' + itemDetail(i) + '.';
    }
    if (st.photos.length > prev.photos.length) return 'Got the photo.';
    if (st.repeat && !prev.repeat) return st.repeat.none ? 'Just the once, got it.' : 'Happened more than once, noted.';
    if (st.history.length > prev.history.length) return 'Good to know about the history.';
    if (st.when && (!prev.when || +prev.when.date !== +st.when.date)) return longDate(st.when.date).replace(/ \d{4}$/, '') + ', got it.';
    if (st.cause && !prev.cause) return 'Sounds like ' + st.cause.noun + '.';
    return '';
  }

  /**
   * What the assistant says next. Safety first, then feelings, then say back
   * what we heard, then ask only for what's still missing (each thing once).
   */
  function nextTurn(prev, st, asked) {
    asked = asked || new Set();
    if (st.flags.danger && !prev.flags.danger) {
      return { key: 'safety', text: 'If anyone is hurt or in danger, call 000 now. I’ll be right here when you’re ready.' };
    }
    const bits = [];
    if (st.flags.electrics && !prev.flags.electrics) {
      bits.push('Careful: water near electrics is dangerous. If it’s safe to, switch that circuit off at the switchboard.');
    } else if (st.flags.feeling && !prev.flags.feeling) {
      bits.push('That sounds really stressful. Take your time, there’s no wrong way to tell it.');
    } else {
      const ack = acknowledge(prev, st);
      if (ack) bits.push(ack);
    }
    if (st.done) {
      bits.push('That’s plenty. Tap Done and we’ll check it together.');
      return { key: 'done', text: bits.join(' ') };
    }
    const q = QUESTIONS.find((x) => x.missing(st) && !asked.has(x.key));
    if (q) { bits.push(q.text); return { key: q.key, text: bits.join(' ') }; }
    bits.push('Anything else? Or tap Done and we’ll check it together.');
    return { key: 'open', text: bits.join(' ') };
  }

  /** The "tell us more" box, written for them from their own words. */
  function story(st) {
    const out = [];
    const say = (text) => out.push({ text });
    const gap = (text) => out.push({ text, missing: true });
    const cap = (s) => s[0].toUpperCase() + s.slice(1);

    if (st.when) say('On ' + longDate(st.when.date).replace(/ \d{4}$/, '') + (st.when.part ? ', at ' + st.when.part : '') + ', ');
    else { gap('[When did it happen?]'); say(' '); }

    let cause = st.cause ? st.cause.noun : null;
    if (cause && st.specific && st.cause.type === 'storm' && st.specific !== 'Storm') cause += ' with ' + st.specific.toLowerCase();
    if (cause) say((st.when ? cause : cap(cause)) + ' caused damage');
    else gap(st.when ? 'something we didn’t catch caused damage' : 'Something we didn’t catch caused damage');

    if (st.areas.length) say(' in the ' + st.areas.map((a) => a.name.toLowerCase()).join(' and ') + '. ');
    else say('. ');

    if (st.items.length) {
      say(st.items.map((i) => 'The ' + i.name.toLowerCase() + (i.plural ? ' are ' : ' is ') + itemDetail(i) + '.').join(' ') + ' ');
    } else gap('[What’s been damaged?] ');

    if (st.repeat && !st.repeat.none) say(st.repeat.dates.length ? 'It happened again on ' + dayList(st.repeat.dates, true) + '. ' : 'It has happened more than once. ');
    if (st.mitigation.length) say(st.mitigation.map((m) => m.text + '.').join(' ') + ' ');
    if (st.history.length) say(cap(st.history.map((h) => h.text).join(' and ')) + '.');
    return out;
  }

  /** A believable walk-through for demos, with dates that fit whenever it's played. */
  function sampleScript(now) {
    let storm = addDays(atNoon(now || new Date()), -14);
    while (storm.getDay() !== 5) storm = addDays(storm, -1);
    return [
      'Okay, so we had that massive storm Friday night, the ' + ORDINALS[storm.getDate() - 1] + ', and honestly it’s been a nightmare.',
      'I’m in the living room. Water’s coming through the ceiling right next to the air con unit.',
      'There’s a big brown stain, it’s kind of bubbling, and the downlight was dripping. Photo.',
      'Carpet underneath is soaked, maybe a metre across. I’ve put a bucket down. Photo.',
      'And it leaked again last Friday and Saturday when it really bucketed down.',
      'The roof’s older. We’ve had a few spots patched before, but they’d held.',
      'I think that’s everything in here.'
    ];
  }

  return {
    analyze, nextTurn, facts, evidence, story, sampleScript, parseDates,
    shortDate, longDate, dayList, emptyState, normalise,
    OPENER: { key: 'open', text: 'Tell me what happened. Start wherever makes sense, and I’ll ask if I miss anything.' }
  };
});
