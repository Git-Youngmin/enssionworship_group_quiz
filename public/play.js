// 참가자(폰) 화면: 닉네임 → 답 쓰기 → 투표 → 결과
import { h, mount, toast, store, connectRoom, statusBanner, syncClock, timerEl, announce, nameTags, tallyView, awardsView, finaleTitle, recapView, controlsBar, clearBar, remainingMs, slip, stamp, voteDots, logo, icon, FATAL_TEXT } from './common.js';
import { keepAwake } from './extras.js';

const app = document.getElementById('app');
const params = new URLSearchParams(location.search);
const code = (params.get('code') ?? '').trim();

// 코드가 없거나 잘못되면 코드 입력 화면
if (!/^\d{4}$/.test(code)) {
  mount(
    app,
    h('div', { class: 'center', style: 'margin-top:8vh' }, logo(), h('h1', { style: 'margin-top:12px' }, '방 코드를 입력해 주세요')),
    h('form', { class: 'card', style: 'display:flex;flex-direction:column;gap:12px', onsubmit: (e) => {
      e.preventDefault();
      const v = e.target.code.value.trim();
      if (/^\d{4}$/.test(v)) location.href = `/play.html?code=${v}`;
      else toast('방 코드는 숫자 4자리예요.');
    } },
      h('input', { class: 'field', name: 'code', 'aria-label': '방 코드', inputmode: 'numeric', maxlength: 4, placeholder: '예) 1234', autocomplete: 'off', spellcheck: 'false', style: 'text-align:center;font-size:1.6em' }),
      h('button', { class: 'btn block', type: 'submit' }, '입장하기')),
  );
  throw new Error('no code');
}

const PLAYER_KEY = `jinquiz.player.${code}`;
const HOST_KEY = 'jinquiz.host';
let playerToken = store.get(PLAYER_KEY);
const hostInfo = store.get(HOST_KEY);
const hostToken = hostInfo?.code === code ? hostInfo.hostToken : null; // 같은 기기에서 만든 방이면 조작 막대도 보여 줌

let view = null;
let drafts = {}; // 쓰는 중인 답 (다시 그려져도 입력이 사라지지 않게)
let renderKey = '';
let editing = false; // 제출 후 "답 고치기"를 누른 상태
let conn;

// ───────────── 답 임시 저장 ─────────────
// 쓰는 동안 서버에 조용히 저장해 둔다. 마감되면 쓴 만큼 답이 되고, 새로고침해도 남는다.
const DRAFT_KEY = `jinquiz.draft.${code}`;
let draftTimer = null;
let lastSent = '';

function scheduleDraft() {
  store.set(DRAFT_KEY, { token: playerToken, drafts });
  if (remainingMs() < 4000) return flushDraft(); // 마감 직전에는 바로 보낸다
  draftTimer ??= setTimeout(flushDraft, 1500);
}

function flushDraft() {
  clearTimeout(draftTimer);
  draftTimer = null;
  if (view?.phase !== 'writing' || !view.me) return;
  const body = JSON.stringify(drafts);
  if (body === lastSent) return;
  if (conn.send({ t: 'saveDraft', answers: drafts }, { quiet: true })) lastSent = body;
}
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushDraft());
window.addEventListener('pagehide', flushDraft);

conn = connectRoom({
  code,
  hello: () => ({ playerToken, hostToken }),
  onStatus: (st) => {
    if (st !== 'online') lastSent = ''; // 다시 연결되면 임시 저장을 한 번 더 보낸다
    statusBanner(st);
  },
  onJoined: (m) => {
    playerToken = m.playerToken;
    store.set(PLAYER_KEY, playerToken);
    if (m.reclaimed) toast('이어서 참가했어요.');
  },
  onError: (m) => {
    if (m.code === 'BAD_TOKEN') { store.del(PLAYER_KEY); playerToken = null; return; }
    if (m.code === 'BAD_HOST_TOKEN') return;
    if (['NO_ROOM', 'EXPIRED', 'KICKED'].includes(m.code)) return;
    // 닉네임 입력 화면에서 난 오류는 입력칸 바로 아래에 보여 주고 그쪽으로 포커스를 옮긴다
    if (!view?.me && JOIN_ERRORS.has(m.code)) return showNickError(m.message);
    toast(m.message);
  },
  onFatal: (why) => {
    if (why !== 'KICKED') store.del(PLAYER_KEY);
    clearBar();
    mount(app, h('div', { class: 'card center', style: 'margin-top:18vh;display:flex;flex-direction:column;gap:14px;align-items:center' },
      icon(why === 'EXPIRED' ? 'door' : 'question', { size: 44 }),
      h('p', null, FATAL_TEXT[why]),
      h('a', { class: 'btn', href: '/' }, '처음으로')));
  },
  onView: (v) => {
    const prev = view;
    view = v;
    syncClock(v);
    if (v.phase === 'writing' && v.me) {
      // 이 기기에 남아 있는 임시 저장(더 최신)을 먼저 살리고, 없으면 서버에 저장된 내용을 쓴다
      if (Object.keys(drafts).length === 0) {
        const saved = store.get(DRAFT_KEY);
        drafts = { ...(saved?.token === playerToken && saved?.drafts ? saved.drafts : v.writing.myAnswers) };
      }
      if (lastSent === '' && filledCount(v) > 0 && !v.writing.submitted) scheduleDraft();
    } else {
      if (prev?.phase === 'writing' && prev.me && !prev.writing.submitted && filledCount(prev) > 0) toast('마감됐어요. 쓰던 답을 그대로 냈어요.');
      store.del(DRAFT_KEY);
    }
    render();
  },
});

const send = (o) => conn.send(o);
const JOIN_ERRORS = new Set(['NAME_EMPTY', 'NAME_TOO_LONG', 'NAME_TAKEN', 'ROOM_FULL', 'GAME_OVER']);

function showNickError(msg) {
  const err = document.getElementById('nick-err');
  const input = document.getElementById('nick');
  if (err) err.textContent = msg;
  if (input) { input.setAttribute('aria-invalid', 'true'); input.focus(); }
}

function render() {
  const v = view;
  let key = `${v.phase}|${v.me ? 'in' : 'out'}|${v.round?.index ?? ''}|${v.writing ? v.writing.submitted && !editing : ''}`;
  if (!v.me) key = `out|${v.phase}`;
  // 닉네임을 쓰는 중에 다른 사람이 들어오거나 나가도 입력칸을 다시 그리지 않는다 (쓰던 글자가 지워지지 않게)
  if (!v.me && key === renderKey) {
    const c = document.getElementById('joincount');
    if (c) c.textContent = `방 ${v.code} · 지금 ${v.players.length}명`;
    return;
  }
  // 같은 화면 안에서의 갱신(입장 현황, 제출 수 등)은 입력 중인 칸을 건드리지 않도록 일부만 고친다
  if (key === renderKey && v.phase === 'writing' && (!v.writing.submitted || editing)) {
    const s = document.getElementById('prog');
    if (s) s.textContent = `${v.writing.doneCount}/${v.writing.total}명 제출`;
    return;
  }
  if (key === renderKey && v.phase === 'guessing' && updateGuessing(v)) return;
  renderKey = key;
  announce({ lobby: '대기실에 들어왔어요', writing: '답 쓰기가 시작됐어요', guessing: `${(v.round?.index ?? 0) + 1}번째 문제, 투표가 시작됐어요`, reveal: '정답이 공개됐어요', final: '어워드가 시작됐어요' }[v.phase] ?? '');
  clearBar();

  if (!v.me) return mount(app, joinScreen(v));
  const screens = { lobby: lobbyScreen, writing: writingScreen, guessing: guessingScreen, reveal: revealScreen, final: finalScreen };
  keepAwake(v.isHost && v.phase !== 'final'); // 폰 하나로 진행하는 진행자의 화면이 꺼지지 않게
  if (v.isHost) document.body.append(controlsBar(v, send)); // 먼저 만들어야 아래 여백(--bar)이 맞춰진다
  mount(app, screens[v.phase](v));
  if (v.isHost) {
    app.prepend(h('a', { href: '/host.html', class: 'muted', style: 'align-self:flex-end;min-height:44px;display:flex;align-items:center;gap:6px' }, icon('monitor', { size: 18 }), '진행자 화면 보기'));
  }
}

/** 투표 화면에서 바뀐 것(투표 점, 고른 후보)만 고친다. 버튼을 새로 만들지 않아야 형광펜이 칠해지는 움직임이 보인다 */
function updateGuessing(v) {
  const r = v.round;
  const dots = app.querySelector('.dots');
  if (!dots) return false;
  dots.replaceWith(voteDots(r.votedCount, r.voterTotal));
  if (r.isMine) return true;
  const buttons = [...app.querySelectorAll('.cand')];
  if (buttons.length !== r.candidates.length) return false;
  for (const b of buttons) {
    const sel = b.dataset.id === r.myVote;
    b.setAttribute('aria-pressed', String(sel));
    if (sel === b.classList.contains('sel')) continue;
    b.classList.toggle('sel', sel);
    if (sel) b.prepend(icon('check', { size: 20 }));
    else b.querySelector('svg')?.remove();
  }
  const note = document.getElementById('vote-note');
  if (note) note.textContent = r.myVote ? VOTED_NOTE : '';
  return true;
}

const VOTED_NOTE = '투표 완료! 마음이 바뀌면 다시 눌러도 돼요.';
const filledCount = (v) => v.questions.filter((q) => (drafts[q.id] ?? '').trim()).length;

// ───────────── 화면들 ─────────────
function joinScreen(v) {
  if (v.phase === 'final') return h('div', { class: 'card center' }, h('p', null, '이미 끝난 게임이에요. 다음에 또 만나요.'));
  const input = h('input', { class: 'field', id: 'nick', name: 'nickname', maxlength: v.limits.nameMax, placeholder: '닉네임 (예: 민수)', autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'nick-err', style: 'font-size:1.3em;text-align:center' });
  input.addEventListener('input', () => { input.removeAttribute('aria-invalid'); const e = document.getElementById('nick-err'); if (e) e.textContent = ''; });
  const go = (e) => {
    e?.preventDefault();
    const name = input.value.trim();
    if (!name) return showNickError('닉네임을 입력해 주세요.');
    send({ t: 'join', name });
  };
  return [
    h('div', { class: 'center', style: 'margin-top:8vh' }, logo(), h('h1', { style: 'margin-top:12px' }, '누구일까?'), h('p', { class: 'muted', id: 'joincount' }, `방 ${v.code} · 지금 ${v.players.length}명`)),
    h('form', { class: 'card', style: 'display:flex;flex-direction:column;gap:12px', onsubmit: go }, h('label', { for: 'nick' }, '이름 대신 쓸 닉네임을 알려 주세요'), input, h('p', { id: 'nick-err', class: 'field-err', role: 'alert' }), h('button', { class: 'btn block', type: 'submit' }, '들어가기')),
    h('p', { class: 'muted center' }, '로그인 없이 닉네임만 써요. 게임이 끝나면 모두 지워져요.'),
  ];
}

function lobbyScreen(v) {
  return [
    h('div', { class: 'center', style: 'margin-top:5vh;display:flex;flex-direction:column;gap:8px;align-items:center' }, icon('hourglass', { size: 40 }), h('h1', null, `${v.me.name}님, 어서 오세요!`), h('p', { class: 'muted' }, '진행자가 시작하면 질문이 나와요')),
    h('div', null, h('p', { class: 'center muted', style: 'margin-bottom:14px' }, `지금 ${v.players.length}명`), nameTags(v)),
  ];
}

function writingScreen(v) {
  if (v.writing.submitted && !editing) {
    return [
      h('div', { class: 'center', style: 'margin-top:6vh;display:flex;flex-direction:column;gap:8px;align-items:center' }, icon('check', { size: 44 }), h('h1', null, '제출 완료!'), h('p', { class: 'muted' }, '다른 사람들을 기다리고 있어요')),
      timerEl(),
      h('div', null, h('p', { class: 'center muted', style: 'margin-bottom:14px' }, `${v.writing.doneCount}/${v.writing.total}명 제출`), nameTags(v, { showDone: true })),
      h('button', { class: 'btn ghost block', onclick: () => { drafts = { ...v.writing.myAnswers }; editing = true; renderKey = ''; render(); } }, '답 고치기'),
    ];
  }
  const prog = h('span', { class: 'prog' }, `${filledCount(v)}/${v.questions.length}칸 작성`);
  const fields = v.questions.map((q, i) => {
    const ta = h('textarea', { class: 'field', maxlength: v.limits.answerMax, placeholder: '여기에 답을 써 주세요 (비워도 돼요)', rows: 2, 'aria-label': q.text });
    ta.value = drafts[q.id] ?? '';
    const cnt = h('div', { class: 'counter' }, `${[...ta.value].length}/${v.limits.answerMax}`);
    ta.addEventListener('input', () => {
      drafts[q.id] = ta.value;
      cnt.textContent = `${[...ta.value].length}/${v.limits.answerMax}`;
      prog.textContent = `${filledCount(v)}/${v.questions.length}칸 작성`;
      scheduleDraft();
    });
    return h('div', { class: 'card' }, h('div', { class: 'q', style: 'text-align:left;margin-bottom:8px' }, `${i + 1}. ${q.text}`), ta, cnt);
  });
  return [
    h('div', { style: 'display:flex;justify-content:space-between;align-items:center' }, h('span', { class: 'step' }, '답 쓰기'), h('span', { class: 'muted', id: 'prog' }, `${v.writing.doneCount}/${v.writing.total}명 제출`)),
    timerEl(),
    h('p', { class: 'muted center' }, '지금 쓴 답은 아무도 못 봐요. 나중에 익명으로만 나와요. 마감되면 쓴 만큼 자동으로 제출돼요.'),
    fields,
    h('div', { class: 'submit-bar' }, prog, h('button', { class: 'btn', onclick: () => { editing = false; send({ t: 'submitAnswers', answers: drafts }); } }, '제출하기')),
  ];
}

function guessingScreen(v) {
  const r = v.round;
  const head = h('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:12px' }, h('span', { class: 'step' }, `${r.index + 1} / ${r.total}번째`), voteDots(r.votedCount, r.voterTotal));
  const top = [head, timerEl(), h('div', { class: 'slot' }, h('div', { class: 'q' }, r.questionText), slip(r.answerText))];
  if (r.isMine) {
    return [...top, h('div', { class: 'push' }, h('div', { class: 'say' }, '이건 내 답이에요. 표정 관리 부탁해요!'))];
  }
  return [
    ...top,
    h('div', { class: 'push' },
      h('p', { class: 'center' }, '이 답은 누가 썼을까요?'),
      h('div', { class: 'cands' }, r.candidates.map((c) => h('button', { class: `cand${r.myVote === c.id ? ' sel' : ''}`, dataset: { id: c.id }, 'aria-pressed': String(r.myVote === c.id), onclick: () => send({ t: 'vote', roundIndex: r.index, targetId: c.id }) }, r.myVote === c.id && icon('check', { size: 20 }), c.name))),
      h('p', { class: 'muted center', id: 'vote-note', style: 'min-height:1.6em' }, r.myVote ? VOTED_NOTE : '')),
  ];
}

function revealScreen(v) {
  const r = v.round;
  const mine = r.isMine;
  return [
    h('span', { class: 'step' }, `${r.index + 1} / ${r.total}번째 정답`),
    h('div', { class: 'q' }, r.questionText),
    slip(r.answerText, { compact: true }),
    stamp(r.authors),
    r.authors.length > 1 && h('p', { class: 'center' }, `같은 답을 쓴 사람이 ${r.authors.length}명이에요!`),
    !mine && (r.myCorrect
      ? h('div', { class: 'verdict' }, icon('check', { size: 26 }), '맞혔어요!')
      : h('div', { class: 'verdict no' }, '아쉬워요, 다음엔 맞힐 수 있어요')),
    h('div', { class: 'card' }, tallyView(r)),
    r.correctVoters.length > 0 && h('p', { class: 'center muted' }, `맞힌 사람: ${r.correctVoters.join(', ')}`),
    h('div', { class: 'say' }, icon('mic', { size: 26 }), mine ? '한마디 해 주세요! 이 답에 얽힌 이야기가 있나요?' : `${r.authors.map((a) => `${a.name}님`).join(', ')}의 한마디를 들어 볼까요?`),
    h('p', { class: 'muted center' }, '진행자가 다음으로 넘길 때까지 기다려 주세요'),
  ];
}

function finalScreen(v) {
  const f = v.final;
  return [
    finaleTitle(),
    awardsView(f),
    f.mine && h('p', { class: 'center muted' }, `나는 ${f.mine.guesses}번 중 ${f.mine.correct}번 맞혔어요`),
    h('h2', { class: 'center', style: 'font-size:1.15em;margin-top:8px' }, '오늘 나온 이야기'),
    recapView(f),
    h('p', { class: 'muted center' }, '이 방의 답과 기록은 곧 모두 삭제돼요.'),
    h('a', { class: 'btn ghost', href: '/' }, '처음으로'),
  ];
}
