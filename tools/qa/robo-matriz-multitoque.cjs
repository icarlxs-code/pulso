// Robô da matriz de multitoque no jogo de verdade: chart sintético com todas as combinações, toques nativos (CDP).
// Uso: npx vite --port 5180 (outro terminal) e depois
//   DIFF=extreme node tools/qa/robo-matriz-multitoque.cjs musica-de-2-minutos.wav   (ONLY=5,17 roda só esses casos; LOG=1 mostra os eventos)
// Se o Playwright do projeto não achar o navegador: PW_EXEC=/opt/pw-browsers/chromium (ou outro Chromium).
// A música precisa ter mais de 80 s (o chart sintético vai até ~75 s). Um dedo por nota, do jeito certo; os
// eventos do mesmo instante saem juntos (como uma mão de verdade).
const { chromium } = require('playwright');
const DIFF = process.env.DIFF || 'extreme';
const B = (b) => b; // batidas
// cada caso: notas com batida relativa (b), pista (l), tipo (k), fim (e), direção (d), caminho (p)
const CASES = [
  ['longa→longa mesma pista', [{ b: 0, l: 1, k: 'hold', e: 2 }, { b: 3, l: 1, k: 'hold', e: 5 }]],
  ['longa→longa vizinha', [{ b: 0, l: 0, k: 'hold', e: 2 }, { b: 2.5, l: 1, k: 'hold', e: 4 }]],
  ['duas longas juntas', [{ b: 0, l: 0, k: 'hold', e: 4 }, { b: 0, l: 2, k: 'hold', e: 4 }]],
  ['longa→arraste lateral', [{ b: 0, l: 0, k: 'hold', e: 2 }, { b: 2.5, l: 1, k: 'swipe', d: 'right' }]],
  ['longa→arraste vertical', [{ b: 0, l: 2, k: 'hold', e: 2 }, { b: 2.5, l: 2, k: 'swipe', d: 'down' }]],
  ['arrastes opostos juntos', [{ b: 0, l: 0, k: 'swipe', d: 'left' }, { b: 0, l: 2, k: 'swipe', d: 'right' }]],
  ['↑↑ vizinhas', [{ b: 0, l: 0, k: 'swipe', d: 'up' }, { b: 0, l: 1, k: 'swipe', d: 'up' }]],
  ['→→ vizinhas', [{ b: 0, l: 0, k: 'swipe', d: 'right' }, { b: 0, l: 1, k: 'swipe', d: 'right' }]],
  ['←← vizinhas', [{ b: 0, l: 1, k: 'swipe', d: 'left' }, { b: 0, l: 2, k: 'swipe', d: 'left' }]],
  ['longa + toque juntos', [{ b: 0, l: 0, k: 'hold', e: 3 }, { b: 0, l: 2, k: 'tap' }]],
  ['duas longas + toque', [{ b: 0, l: 0, k: 'hold', e: 4 }, { b: 0, l: 2, k: 'hold', e: 4 }, { b: 2, l: 1, k: 'tap' }]],
  ['duas longas → arraste', [{ b: 0, l: 0, k: 'hold', e: 2 }, { b: 0, l: 2, k: 'hold', e: 2 }, { b: 2.6, l: 1, k: 'swipe', d: 'down' }]],
  ['arraste → longa', [{ b: 0, l: 1, k: 'swipe', d: 'right' }, { b: 1, l: 1, k: 'hold', e: 3 }]],
  ['três toques juntos', [{ b: 0, l: 0, k: 'tap' }, { b: 0, l: 1, k: 'tap' }, { b: 0, l: 2, k: 'tap' }]],
  ['longa + toque + arraste juntos', [{ b: 0, l: 0, k: 'hold', e: 2 }, { b: 0, l: 1, k: 'tap' }, { b: 0, l: 2, k: 'swipe', d: 'up' }]],
  ['semicolcheias alternando', Array.from({ length: 12 }, (_, i) => ({ b: i * 0.25, l: i % 3, k: 'tap' }))],
  ['segura e o outro toca 5×', [{ b: 0, l: 0, k: 'hold', e: 6 }, ...[1, 2, 3, 4, 5].map((b) => ({ b, l: 2, k: 'tap' }))]],
  ['segura e o outro arrasta', [{ b: 0, l: 2, k: 'hold', e: 6 }, { b: 1, l: 0, k: 'swipe', d: 'up' }, { b: 2.5, l: 0, k: 'swipe', d: 'right' }, { b: 4, l: 1, k: 'swipe', d: 'left' }]],
  ['dois seguram, terceiro toca', [{ b: 0, l: 0, k: 'hold', e: 6 }, { b: 0, l: 2, k: 'hold', e: 6 }, { b: 2, l: 1, k: 'tap' }, { b: 4, l: 1, k: 'tap' }]],
  ['soltar em ordens diferentes', [{ b: 0, l: 0, k: 'hold', e: 2 }, { b: 0, l: 2, k: 'hold', e: 3 }, { b: 4, l: 0, k: 'hold', e: 7 }, { b: 4, l: 2, k: 'hold', e: 6 }]],
  ['diagonais juntas', [{ b: 0, l: 0, k: 'swipe', d: 'downLeft' }, { b: 0, l: 2, k: 'swipe', d: 'upRight' }]],
  ['direção trocando rápido', [0, 0.6, 1.2, 1.8].map((b, i) => ({ b, l: i % 2 ? 2 : 0, k: 'swipe', d: i % 2 ? 'right' : 'left' }))],
  ['longa com seta + toques', [{ b: 0, l: 1, k: 'hold', e: 3, d: 'up' }, { b: 1, l: 2, k: 'tap' }, { b: 2, l: 0, k: 'tap' }]],
  ['longa em curva + toque', [{ b: 0, l: 0, k: 'hold', e: 4, p: [[1, 0], [3, 1]] }, { b: 2, l: 2, k: 'tap' }]],
];
const ONLY = process.env.ONLY ? process.env.ONLY.split(',').map(Number) : null;
const ANG = { right: 0, upRight: 45, up: 90, upLeft: 135, left: 180, downLeft: 225, down: 270, downRight: 315 };
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'], ...(process.env.PW_EXEC ? { executablePath: process.env.PW_EXEC } : {}) });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  // o robô nunca escreve no banco de verdade (a música de teste fica só no navegador do teste)
  await ctx.route(/supabase\.co/, (r) => r.abort());
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto('http://localhost:5180/');
  await page.waitForTimeout(2500);
  const skip = page.getByRole('button', { name: 'Pular' });
  if (await skip.count()) await skip.click();
  await page.waitForTimeout(600);
  await page.evaluate(() => import('/src/app/nav.ts').then((m) => m.navigate({ name: 'upload' })));
  await page.waitForTimeout(600);
  await page.setInputFiles('#upload-file', process.argv[2]);
  for (let k = 0; k < 240; k++) {
    const n = await page.evaluate(() => import('/src/app/store.ts').then((m) => m.getState().catalog.length));
    if (n > 0) break;
    await page.waitForTimeout(500);
  }
  const id = await page.evaluate(() => import('/src/app/store.ts').then((m) => m.getState().catalog[0].id));
  await page.evaluate(([id, d]) => import('/src/app/nav.ts').then((m) => m.navigate({ name: 'game', songId: id, difficulty: d })), [id, DIFF]);
  await page.getByText('TOQUE OS DOIS BLOCOS').waitFor({ timeout: 60000 });
  // monta o chart: 120 BPM, casos em sequência com 3 batidas de folga
  const notes = []; const caseAt = []; let base = 4;
  for (const [name, ns] of CASES.filter((_, i) => !ONLY || ONLY.includes(i))) {
    caseAt.push({ name, b0: base });
    let last = 0;
    for (const n of ns) {
      const m = { b: base + n.b, l: n.l, k: n.k };
      if (n.e !== undefined) { m.e = base + n.e; last = Math.max(last, n.e); }
      if (n.d) m.d = n.d;
      if (n.p) m.p = n.p.map(([bb, x]) => [base + bb, x]);
      last = Math.max(last, n.b);
      notes.push(m);
    }
    base += last + 3;
  }
  notes.sort((a, c) => a.b - c.b || a.l - c.l);
  const raw = { format: 1, song: 'matriz', difficulty: DIFF, version: 'teste-matriz', timing: { bpm: 120, offset: 1 }, duration: 1 + base * 0.5 + 2, notes };
  await page.evaluate(() => import('/src/game/engine/session.ts').then((m) => {
    const P = m.GameSession.prototype;
    if (!P.__j) { P.__j = 1; const oj = P.judge; P.judge = function (note, part, j, d, t) { (window.__log ||= []).push(`JULGA ${note.kind}@${note.t.toFixed(3)}/p${note.lane}${note.dir ? '/' + note.dir : ''} ${part} ${j} delta ${Math.round(d)} em ${t.toFixed(3)}`); return oj.call(this, note, part, j, d, t); }; }
    if (!P.__w) { P.__w = 1; for (const k of ['pointerDown', 'pointerUp', 'flick']) { const o = P[k]; P[k] = function (...a) { (window.__log ||= []).push(k + ' ' + JSON.stringify(a.map((x) => typeof x === 'number' ? Math.round(x * 1000) / 1000 : x))); return o.apply(this, a); }; } }
  }));
  await page.evaluate(() => { for (const k of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) window.addEventListener(k, (e) => (window.__log ||= []).push(`${k} mudou:${[...e.changedTouches].map((x) => x.identifier + '@' + Math.round(x.clientX) + ',' + Math.round(x.clientY)).join(' ')} ativos:${[...e.touches].map((x) => x.identifier).join(',')}`), { capture: true }); });
  const ok = await page.evaluate((raw) => window.__pulso.ctrl.testApi().useChart(raw), raw);
  if (!ok) { console.log('não trocou o chart'); process.exit(1); }
  const api = await page.evaluate(() => {
    const a = window.__pulso.ctrl.testApi();
    return { notes: a.chart.notes, lx: [0, 1, 2].map((l) => a.laneClientX(l)), w: a.laneWidth(), y: a.padClientY() };
  });
  const X = (lx) => api.lx[0] + lx * (api.lx[1] - api.lx[0]);
  const Y = api.y;
  const cdp = await ctx.newCDPSession(page);
  const P = (i, x, y) => ({ x, y, id: i, radiusX: 8, radiusY: 8, force: 1 });
  // começa com os dois polegares
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [P(1, X(0), Y), P(2, X(2), Y)] });
  await page.getByRole('button', { name: 'Pausar' }).waitFor();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.evaluate(() => {
    const inp = window.__pulso.ctrl.input;
    for (const k of ['fingerMove', 'fingerUp', 'setEnabled', 'setTarget']) {
      const o = inp[k].bind(inp);
      inp[k] = (...a) => { const f = inp.fingers.get(a[0]); (window.__log ||= []).push(`IC.${k}(${JSON.stringify(a[0])}) enabled=${inp.enabled} target=${!!inp.target} sent=${f ? f.sent : 'sem dedo'} outside=${f ? f.outside : '-'}`); return o(...a); };
    }
  });
  // agenda: um dedo por nota, do jeito certo
  const acts = []; let fid = 100;
  const holdX = (n, t) => { const p = n.path; if (t <= p[0].t) return p[0].x; for (let i = 1; i < p.length; i++) if (t <= p[i].t) return p[i - 1].x + ((p[i].x - p[i - 1].x) * (t - p[i - 1].t)) / ((p[i].t - p[i - 1].t) || 1); return p[p.length - 1].x; };
  const sw = (i, x, y, dir, t) => { const a = (ANG[dir] * Math.PI) / 180; const d = api.w * 0.55; for (let k = 1; k <= 4; k++) acts.push({ t: t + k * 0.008, kind: 'move', id: i, x: x + (Math.cos(a) * d * k) / 4, y: y - (Math.sin(a) * d * k) / 4 }); return [x + Math.cos(a) * d, y - Math.sin(a) * d]; };
  for (const n of api.notes) {
    const i = ++fid; const x = X(n.lane);
    if (n.kind === 'tap' || n.kind === 'stage') { acts.push({ t: n.t, kind: 'start', id: i, x, y: Y }, { t: n.t + 0.05, kind: 'end', id: i, x, y: Y }); }
    else if (n.kind === 'swipe') { acts.push({ t: n.t - 0.03, kind: 'start', id: i, x, y: Y }); const [ex, ey] = sw(i, x, Y, n.dir, n.t - 0.03); acts.push({ t: n.t + 0.06, kind: 'end', id: i, x: ex, y: ey }); }
    else {
      acts.push({ t: n.t, kind: 'start', id: i, x, y: Y });
      for (let tt = n.t + 0.05; tt < n.end; tt += 0.05) acts.push({ t: tt, kind: 'move', id: i, x: X(holdX(n, tt)), y: Y });
      const ex = X(holdX(n, n.end));
      if (n.endDir) { const [fx, fy] = sw(i, ex, Y, n.endDir, n.end - 0.01); acts.push({ t: n.end + 0.05, kind: 'end', id: i, x: fx, y: fy }); }
      else acts.push({ t: n.end + 0.03, kind: 'end', id: i, x: ex, y: Y });
    }
  }
  acts.sort((a, c) => a.t - c.t || (a.kind === 'end' ? -1 : 1));
  const active = new Map();
  const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  let k = 0;
  const state = () => page.evaluate(() => [window.__pulso.ctrl.audio.songTime(), window.__pulso.ctrl.currentPhase]);
  // eventos do mesmo instante saem juntos (sem esperar a resposta de cada um), na ordem certa
  while (k < acts.length) {
    const [now, ph] = await state();
    if (ph === 'failed' || ph === 'finishing' || ph === 'finished') break;
    const batch = [];
    while (k < acts.length && acts[k].t <= now + 0.012) {
      const a = acts[k++];
      if (a.kind === 'start') { active.set(a.id, a); batch.push(['touchStart', [...active.values()].map((v) => P(v.id, v.x, v.y))]); }
      else if (a.kind === 'move') { if (!active.has(a.id)) continue; active.set(a.id, a); batch.push(['touchMove', [...active.values()].map((v) => P(v.id, v.x, v.y))]); }
      else { if (!active.has(a.id)) continue; active.delete(a.id); batch.push(['touchEnd', [P(a.id, a.x, a.y)]]); }
    }
    if (batch.length) await Promise.all(batch.map(([type, pts]) => send(type, pts)));
  }
  if (active.size) await send('touchEnd', []);
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => {
    const c = window.__pulso.ctrl; const s = c.session;
    const fn = s.failNote;
    return { phase: c.currentPhase, counts: s.stats().counts, stray: s.strayTaps, falha: fn ? { kind: fn.kind, t: fn.t, lane: fn.lane, dir: fn.dir } : null, states: s.states.map((x) => [x.status, x.judgment, x.tailJudgment, x.hitAt]) };
  });
  const bad = [];
  api.notes.forEach((n, i) => { const [st, j, tj] = r.states[i]; if (j === 'miss' || tj === 'miss' || st === 'pending' || st === 'holding') { const c = [...caseAt].reverse().find((c) => (n.t - 1) / 0.5 >= c.b0 - 0.01); bad.push(`${c ? c.name : '?'}: ${n.kind}/p${n.lane} ${st}/${j}/${tj}`); } });
  console.log(`${DIFF}: fase ${r.phase}, notas ${api.notes.length}, contagem ${JSON.stringify(r.counts)}, fora da tecla ${r.stray}, nota que encerrou: ${JSON.stringify(r.falha)}`);
  console.log(bad.length ? 'FALHAS:\n  ' + bad.join('\n  ') : 'nenhuma falha');
  if (process.env.LOG) console.log((await page.evaluate(() => window.__log || [])).join('\n'));
  if (process.env.LOG) console.log(api.notes.map((n) => n.kind + ' t=' + n.t.toFixed(3) + ' p' + n.lane + ' ' + (n.dir || '')).join('\n'));
  await b.close();
})();
