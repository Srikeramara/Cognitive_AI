/* Pathwise prototype chrome: sidebar, topbar, flow bar, annotation notes, tabs, toggles */
(function () {
  const SCREENS = [
    { f: 'index.html', t: 'Prototype flow map', g: 'Overview' },
    { f: 'login.html', t: 'Sign in & choose role', g: 'Overview' },
    { f: 'faculty-dashboard.html', t: 'Faculty home', g: 'Faculty · Prepare' },
    { f: 'course-setup.html', t: 'Course & syllabus understanding', g: 'Faculty · Prepare' },
    { f: 'assessment-builder.html', t: 'AI-assisted assessment builder', g: 'Faculty · Prepare' },
    { f: 'student-dashboard.html', t: 'Student home', g: 'Student · Take' },
    { f: 'exam-start.html', t: 'Before you begin (transparency)', g: 'Student · Take' },
    { f: 'exam.html', t: 'Live assessment', g: 'Student · Take' },
    { f: 'student-results.html', t: 'Personalised results', g: 'Student · Improve' },
    { f: 'practice.html', t: 'Adaptive practice', g: 'Student · Improve' },
    { f: 'student-progress.html', t: 'Progress over time', g: 'Student · Improve' },
    { f: 'class-insights.html', t: 'Class insights', g: 'Faculty · Understand' },
    { f: 'student-profile.html', t: 'Student insight & replay', g: 'Faculty · Understand' },
    { f: 'item-analysis.html', t: 'Assessment item intelligence', g: 'Faculty · Understand' },
    { f: 'trust-center.html', t: 'Trust & data centre', g: 'Institution' },
  ];
  window.PW_SCREENS = SCREENS;

  const NAV = {
    faculty: [
      ['label', 'Teach'],
      ['faculty-dashboard.html', '⌂', 'Home'],
      ['course-setup.html', '▤', 'Courses & syllabus'],
      ['assessment-builder.html', '✎', 'Assessments'],
      ['label', 'Understand'],
      ['class-insights.html', '◔', 'Class insights'],
      ['student-profile.html', '◉', 'Students', '6'],
      ['item-analysis.html', '⚑', 'Item intelligence', '3'],
      ['label', 'Institution'],
      ['trust-center.html', '⛨', 'Trust & data'],
    ],
    student: [
      ['label', 'Learn'],
      ['student-dashboard.html', '⌂', 'Home'],
      ['exam-start.html', '✎', 'Assessments', '1'],
      ['student-results.html', '◔', 'My results'],
      ['practice.html', '↻', 'Practice'],
      ['student-progress.html', '↗', 'Progress'],
      ['label', 'Account'],
      ['trust-center.html#student', '⛨', 'My data & privacy'],
    ],
  };

  const here = location.pathname.split('/').pop() || 'index.html';
  const body = document.body;
  const role = body.dataset.role;

  /* Sidebar */
  const sb = document.getElementById('sidebar');
  if (sb && role) {
    let h = `<a class="brand" href="index.html"><span class="logo">◈</span><span>Pathwise<small>Cognitive assessment</small></span></a>`;
    NAV[role].forEach((n) => {
      if (n[0] === 'label') { h += `<div class="nav-label">${n[1]}</div>`; return; }
      const active = n[0].split('#')[0] === here ? ' active' : '';
      h += `<a class="nav-item${active}" href="${n[0]}"><span class="ico">${n[1]}</span>${n[2]}${n[3] ? `<span class="count">${n[3]}</span>` : ''}</a>`;
    });
    h += `<div class="foot">CY1101 · Fundamentals of Chemistry<br>Odd Semester 2026–27 · Section A</div>`;
    sb.innerHTML = h;
  }

  /* Topbar */
  const tb = document.getElementById('topbar');
  if (tb && role) {
    const who = role === 'faculty' ? ['MI', 'Dr. Meera Iyer'] : ['AS', 'Arjun Sharma'];
    tb.innerHTML = `
      <div class="search">⌕ <span>Search topics, students, questions…</span></div>
      <div class="spacer"></div>
      <div class="role-switch" title="Prototype: switch perspective">
        <a href="faculty-dashboard.html" class="${role === 'faculty' ? 'on' : ''}">Faculty view</a>
        <a href="student-dashboard.html" class="${role === 'student' ? 'on' : ''}">Student view</a>
      </div>
      <div class="icon-btn">🔔<span class="dot"></span></div>
      <div class="row"><span class="avatar sm">${who[0]}</span><b style="font-size:13px">${who[1]}</b></div>`;
  }

  /* Prototype flow bar */
  const idx = Math.max(0, SCREENS.findIndex((s) => s.f === here));
  const prev = SCREENS[idx - 1], next = SCREENS[idx + 1], cur = SCREENS[idx];
  const notes = [...document.querySelectorAll('[data-note]')];
  const bar = document.createElement('div');
  bar.className = 'proto-bar';
  bar.innerHTML = `
    <a href="index.html" title="Flow map">⊞ Flow</a>
    <a href="${prev ? prev.f : '#'}" class="${prev ? '' : 'dis'}" title="Previous screen">◀</a>
    <div class="pb-title"><b>${idx + 1}/${SCREENS.length} · ${cur.t}</b><span>${cur.g}</span></div>
    <a href="${next ? next.f : '#'}" class="${next ? '' : 'dis'}" title="Next screen">▶</a>
    ${notes.length ? `<button id="notesBtn" title="Toggle design notes (N)">✎ Notes · ${notes.length}</button>` : ''}`;
  body.appendChild(bar);

  /* Annotation notes */
  if (notes.length) {
    const drawer = document.createElement('aside');
    drawer.className = 'notes-drawer';
    let dh = `<div class="row between"><h3>Design notes</h3><button class="btn sm ghost" id="notesClose">✕</button></div>
      <p class="muted small" style="margin-bottom:8px">Why each part of this screen exists, mapped to the concept doc.</p>`;
    notes.forEach((el, i) => {
      if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
      const pin = document.createElement('span');
      pin.className = 'pin'; pin.textContent = i + 1;
      el.appendChild(pin);
      const [title, ...rest] = el.dataset.note.split('|');
      dh += `<div class="note-item" data-i="${i}"><span class="num">${i + 1}</span><div><b>${title}</b>${rest.join('|')}</div></div>`;
    });
    drawer.innerHTML = dh;
    body.appendChild(drawer);
    const btn = document.getElementById('notesBtn');
    const toggle = () => { body.classList.toggle('notes-on'); btn.classList.toggle('on'); };
    btn.onclick = toggle;
    document.getElementById('notesClose').onclick = toggle;
    document.addEventListener('keydown', (e) => {
      if (e.key.toLowerCase() === 'n' && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) toggle();
    });
    drawer.querySelectorAll('.note-item').forEach((it) => {
      it.onclick = () => {
        const el = notes[+it.dataset.i];
        const panel = el.closest('[data-panel]');
        if (panel && !panel.classList.contains('on')) {
          const tb = panel.closest('[data-tabs]').querySelector(`[data-tab="${panel.dataset.panel}"]`);
          if (tb) tb.click();
        }
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
      };
    });
  }

  /* Tabs: <div data-tabs> <div class="tabs"><button data-tab="a"> ... <div data-panel="a"> */
  document.querySelectorAll('[data-tabs]').forEach((root) => {
    const btns = root.querySelectorAll('[data-tab]');
    btns.forEach((b) => b.addEventListener('click', () => {
      btns.forEach((x) => x.classList.toggle('on', x === b));
      root.querySelectorAll('[data-panel]').forEach((p) => p.classList.toggle('on', p.dataset.panel === b.dataset.tab));
    }));
  });

  /* Toggles and chips */
  document.querySelectorAll('.toggle').forEach((t) => t.addEventListener('click', () => t.classList.toggle('on')));
  document.querySelectorAll('.chip[data-toggle]').forEach((c) => c.addEventListener('click', () => c.classList.toggle('on')));
})();
