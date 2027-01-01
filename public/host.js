// 진행자 화면: 방 만들기 → 큰 화면(QR·질문·익명 답·정답 공개) + 하단 조작 패널
import { h, mount, toast, store, qrSvg, inviteButtons, joinUrl, connectRoom, statusBanner, syncClock, timerEl, announce, nameTags, tallyView, awardsView, finaleTitle, recapView, controlsBar, clearBar, slip, stamp, voteDots, logo, icon, FATAL_TEXT } from './common.js';
import { keepAwake, soundToggle, playStamp, playFanfare } from './extras.js';

const app = document.getElementById('app');
const HOST_KEY = 'jinquiz.host';

// 다른 기기(폰)에서 조작하려고 연 링크: #c=1234&k=토큰 → 저장 후 주소창에서 지움
{
  const p = new URLSearchParams(location.hash.slice(1));
  if (/^\d{4}$/.test(p.get('c') ?? '') && p.get('k')) {
    store.set(HOST_KEY, { code: p.get('c'), hostToken: p.get('k') });
    history.replaceState(null, '', location.pathname);
  }
}

let conn = null;
let view = null;
let renderKey = '';
let suspenseUntil = 0; // 정답 공개 전 뜸 들이는 시간의 끝
let notice = '';
let playedKey = ''; // 같은 장면에서 소리가 두 번 나지 않게
let editing = false; // 대기실에서 질문·시간을 바꾸는 중
let editForm = null;
let membersOpen = false; // 게임 중 '참가자 관리'를 펼쳐 둔 상태
let pendingSave = null; // 저장을 보낸 뒤 서버가 반영해 주기를 기다리는 값


// ───────────── 질문 고르기 부품 (방 만들기 · 대기실 "질문·시간 바꾸기"에서 같이 씀) ─────────────
const MAX_Q = 10;
let presetsCache = null;
async function loadPresets() {
  presetsCache ??= await (await fetch('/questions.json')).json();
  return presetsCache;
}

/**
 * 질문 선택 + 시간 설정 카드 두 장.
 * init = { pickedIds: 고른 기본 질문 id 목록, customs: 직접 쓴 질문 글자 목록, write, guess }
 * onChange(고른 개수) 는 고를 때마다 불린다.
 */
function questionForm(presets, init, onChange) {
  const picked = new Set(init.pickedIds);
  const customs = init.customs.map((text) => ({ text })); // 직접 추가한 질문
  let write = init.write;
  let guess = init.guess;
  let rounds = init.roundCount ?? null; // null: 질문 수만큼, 'all': 참가자 수만큼
  const list = h('div', { class: 'qlist' });
  const count = h('span', { class: 'muted' });
  const total = () => picked.size + customs.length;

  const redraw = () => {
    list.replaceChildren(
      ...Object.entries(presets.levels).flatMap(([lv, label]) =>
        presets.questions.filter((q) => q.level === lv).map((q) =>
          h('label', { class: 'qitem' },
            h('input', { type: 'checkbox', checked: picked.has(q.id) || null, onchange: (e) => {
              if (e.target.checked) { if (total() >= MAX_Q) { e.target.checked = false; return toast(`질문은 최대 ${MAX_Q}개예요.`); } picked.add(q.id); } else picked.delete(q.id);
              redraw();
            } }),
            h('span', { class: 'lv' }, label), h('span', null, q.text)))),
      ...customs.map((c, i) => h('label', { class: 'qitem' }, h('input', { type: 'checkbox', checked: true, onchange: () => { customs.splice(i, 1); redraw(); } }), h('span', { class: 'lv' }, '직접'), h('span', null, c.text))),
    );
    count.textContent = `${total()}/${MAX_Q}개 선택 (3~5개 추천)`;
    onChange?.(total());
  };

  const customInput = h('input', { class: 'field', name: 'custom-question', 'aria-label': '직접 질문 추가', maxlength: 60, placeholder: '직접 질문 추가 (예: 가장 좋아하는 간식은?)' });
  const addCustom = () => {
    const text = customInput.value.trim();
    if (!text) return;
    if (total() >= MAX_Q) return toast(`질문은 최대 ${MAX_Q}개예요.`);
    customs.push({ text });
    customInput.value = '';
    redraw();
  };
  customInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addCustom(); } });
  const sel = (base, cur, on) =>
    h('select', { class: 'field', onchange: (e) => on(+e.target.value) },
      [...new Set([...base, cur])].sort((a, b) => a - b).map((o) => h('option', { value: o, selected: o === cur || null }, `${o}초`)));

  const el = h('div', { style: 'display:flex;flex-direction:column;gap:18px' },
    h('div', { class: 'card', style: 'display:flex;flex-direction:column;gap:10px' }, h('h2', null, '오늘의 질문'), count, list,
      h('div', { class: 'row' }, customInput, h('button', { class: 'btn ghost', type: 'button', onclick: addCustom, style: 'flex:none' }, '추가'))),
    h('div', { class: 'card', style: 'display:grid;grid-template-columns:1fr 1fr;gap:10px' },
      h('label', null, h('div', { class: 'muted' }, '답 쓰기 (문항당)'), sel([40, 60, 90, 120], write, (v) => (write = v))),
      h('label', null, h('div', { class: 'muted' }, '투표 (문제당)'), sel([20, 30, 45, 60], guess, (v) => (guess = v))),
      h('label', { style: 'grid-column:1 / -1' }, h('div', { class: 'muted' }, '공개할 문제 수 (하나에 약 2분)'),
        h('select', { class: 'field', name: 'rounds', onchange: (e) => (rounds = e.target.value === '' ? null : e.target.value === 'all' ? 'all' : +e.target.value) },
          [['', '질문 수만큼'], ['all', '참가자 수만큼 (한 명씩 주인공)'], ...[...new Set([6, 8, 10, 12, ...(typeof rounds === 'number' ? [rounds] : [])])].sort((a, b) => a - b).map((n) => [String(n), `${n}문제`])]
            .map(([value, label]) => h('option', { value, selected: value === String(rounds ?? '') || null }, label))))));
  redraw();

  return {
    el,
    total,
    value: () => ({
      questions: [...presets.questions.filter((q) => picked.has(q.id)), ...customs],
      writeSecondsPerQuestion: write,
      guessSeconds: guess,
      roundCount: rounds,
    }),
  };
}

// ───────────── 방 만들기 ─────────────
async function setupScreen() {
  clearBar();
  keepAwake(false);
  editing = false;
  editForm = null;
  mount(app, h('p', { class: 'center muted', style: 'margin-top:20vh' }, '질문 목록을 불러오는 중…'));
  let presets;
  try {
    presets = await loadPresets();
  } catch {
    return mount(app, h('div', { class: 'card center' }, '질문 목록을 불러오지 못했어요. 새로고침해 주세요.'));
  }
  let form;
  const createBtn = h('button', { class: 'btn block', onclick: async () => {
    createBtn.disabled = true;
    const { questions, writeSecondsPerQuestion, guessSeconds, roundCount } = form.value();
    try {
      const r = await fetch('/api/rooms', { method: 'POST', body: JSON.stringify({ questions, settings: { writeSecondsPerQuestion, guessSeconds, roundCount } }) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.message);
      const info = { code: data.code, hostToken: data.hostToken };
      store.set(HOST_KEY, info);
      enterRoom(info);
    } catch (e) {
      toast(e.message || '방을 만들지 못했어요. 잠시 후 다시 시도해 주세요.');
      createBtn.disabled = false;
    }
  } }, '방 만들기');
  form = questionForm(presets, { pickedIds: presets.defaultSet, customs: [], write: 60, guess: 30 }, (n) => (createBtn.disabled = n < 1));

  mount(app,
    h('div', { class: 'center' }, logo(), h('h1', { style: 'margin-top:12px' }, '진행자: 방 만들기'), notice && h('p', { class: 'muted', style: 'margin-top:6px' }, notice)),
    form.el,
    createBtn);
}

// ───────────── 방 연결 ─────────────
function enterRoom({ code, hostToken }) {
  notice = '';
  keepAwake(true); // 진행 중에 화면이 꺼지지 않게
  conn = connectRoom({
    code,
    hello: () => ({ hostToken }),
    onStatus: statusBanner,
    onError: (m) => {
      if (m.code === 'BAD_HOST_TOKEN') { store.del(HOST_KEY); conn.stop(); notice = '진행자 정보가 맞지 않아 새 방을 만들어야 해요.'; setupScreen(); return; }
      if (['NO_ROOM', 'EXPIRED', 'KICKED'].includes(m.code)) return; // 방이 닫힌 경우는 아래 onFatal 이 처리
      pendingSave = null; // 저장이 거절되면 편집 화면을 그대로 두고 이유만 알려 준다
      toast(m.message);
    },
    onFatal: (why) => {
      store.del(HOST_KEY);
      notice = FATAL_TEXT[why];
      setupScreen();
    },
    onView: (v) => {
      if (view && v.phase === 'reveal' && view.phase !== 'reveal') suspenseUntil = Date.now() + 1300; // 도장 찍기 전 잠깐 뜸 들이기
      view = v;
      // 질문 저장이 서버에 반영됐으면 편집 화면을 닫는다
      if (pendingSave && v.phase === 'lobby' && sameSettings(v, pendingSave)) {
        pendingSave = null;
        editing = false;
        editForm = null;
        renderKey = '';
        toast('질문을 바꿨어요.');
      }
      syncClock(v);
      render();
      if (v.phase === 'reveal' && suspenseUntil > Date.now()) setTimeout(render, suspenseUntil - Date.now() + 20);
    },
  });
}

const send = (o) => conn?.send(o);

function render() {
  const v = view;
  const key = `${v.phase}|${v.round?.index ?? ''}|${suspenseUntil > Date.now()}`;
  // 같은 단계 안의 갱신은 화면 전체를 다시 그리되, 조작 막대는 단계가 바뀔 때만 새로 만든다
  const bar = document.querySelector('.controls');
  if (!bar || key !== renderKey || v.phase === 'lobby') {
    bar?.remove();
    document.body.append(controlsBar(v, send, { onCloseRoom: () => { store.del(HOST_KEY); notice = '방을 닫았어요.'; setupScreen(); } }));
  }
  // 질문을 바꾸는 중에 누가 들어와도 편집 화면(쓰던 글자·포커스)을 다시 그리지 않고 입장 현황만 고친다
  if (v.phase === 'lobby' && editing && key === renderKey) {
    const area = document.getElementById('players-area');
    if (area) { area.replaceChildren(...playersBlock(v)); return; }
  }
  if (key !== renderKey) announce({ lobby: '대기실입니다', writing: '답 쓰기가 시작됐어요', guessing: `${(v.round?.index ?? 0) + 1}번째 문제, 투표가 시작됐어요`, reveal: '정답이 공개됐어요', final: '어워드가 시작됐어요' }[v.phase] ?? '');
  renderKey = key;
  const screens = { lobby: lobbyScreen, writing: writingScreen, guessing: guessingScreen, reveal: revealScreen, final: finalScreen };
  mount(app, soundToggle(), screens[v.phase](v));
  playSceneSound(v);
}

function playSceneSound(v) {
  const scene = v.phase === 'reveal' && suspenseUntil <= Date.now() ? `stamp${v.round.index}` : v.phase === 'final' ? 'final' : '';
  if (scene && scene !== playedKey) (v.phase === 'final' ? playFanfare : playStamp)();
  if (scene) playedKey = scene;
  else if (v.phase === 'lobby') playedKey = '';
}

function phoneControlLink() {
  const info = store.get(HOST_KEY);
  const url = `${location.origin}/host.html#c=${info.code}&k=${info.hostToken}`;
  return h('details', { class: 'card' },
    h('summary', { style: 'cursor:pointer;min-height:44px;display:flex;align-items:center;gap:8px' }, icon('phone', { size: 20 }), '다른 기기(폰)에서 조작하기'),
    h('p', { class: 'muted', style: 'margin:8px 0' }, '이 QR로 들어가면 진행자 권한을 가져요. 참가자에게는 보여 주지 마세요.'),
    h('div', { class: 'center' }, qrSvg(url)));
}

// ───────────── 화면들 ─────────────
const sameSettings = (v, sent) =>
  v.questions.map((q) => q.text).join('\n') === sent.questions.map((q) => q.text).join('\n') &&
  v.settings.writeSecondsPerQuestion === sent.writeSecondsPerQuestion &&
  v.settings.guessSeconds === sent.guessSeconds &&
  v.settings.roundCount === sent.roundCount;

const roundsLabel = (n) => (n === 'all' ? '참가자 수만큼' : n == null ? '질문 수만큼' : `${n}문제`);

function kickPlayer(p) {
  if (confirm(`${p.name}님을 내보낼까요?`)) send({ t: 'kick', playerId: p.id });
}

function playersBlock(v) {
  return [
    h('p', { class: 'center muted', style: 'margin-bottom:14px' }, v.players.length ? `입장한 사람 ${v.players.length}명 · 이름표를 누르면 내보낼 수 있어요` : '아직 아무도 없어요. 기다리는 중…'),
    nameTags(v, { onPick: kickPlayer }),
  ];
}

/** 게임 중에 나간 사람 때문에 막힐 때 쓰는 참가자 관리 (접혀 있음) */
function memberPanel(v) {
  return h('details', { class: 'card', open: membersOpen || null, ontoggle: (e) => (membersOpen = e.target.open) },
    h('summary', { style: 'cursor:pointer;min-height:44px;display:flex;align-items:center' }, `참가자 관리 (${v.players.length}명)`),
    h('p', { class: 'muted', style: 'margin:6px 0 16px' }, '투표를 안 하고 나간 사람이 있으면 이름표를 눌러 내보내세요. 흐린 이름표는 연결이 끊긴 사람이에요.'),
    nameTags(v, { onPick: kickPlayer }));
}

/** 대기실의 질문 목록. 시작하기 전까지는 여기서 바꿀 수 있다 */
function questionSheet(v) {
  return h('div', { class: 'sheet' },
    h('h2', { style: 'margin-bottom:6px' }, '오늘의 질문'),
    v.questions.map((q, i) => h('div', null, `${i + 1}. ${q.text}`)),
    h('p', { class: 'muted', style: 'margin-top:8px' }, `답 쓰기 문항당 ${v.settings.writeSecondsPerQuestion}초 · 투표 문제당 ${v.settings.guessSeconds}초 · 문제 수 ${roundsLabel(v.settings.roundCount)}`),
    h('button', { class: 'btn ghost', style: 'margin-top:12px', onclick: startEdit }, '질문·시간 바꾸기'));
}

async function startEdit() {
  let presets;
  try {
    presets = await loadPresets();
  } catch {
    return toast('질문 목록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
  const byId = new Map(presets.questions.map((q) => [q.id, q]));
  const pickedIds = [];
  const customs = [];
  for (const q of view.questions) {
    const p = byId.get(q.id);
    if (p && p.text === q.text) pickedIds.push(q.id);
    else customs.push(q.text);
  }
  editForm = questionForm(presets, { pickedIds, customs, write: view.settings.writeSecondsPerQuestion, guess: view.settings.guessSeconds, roundCount: view.settings.roundCount },
    (n) => document.getElementById('save-q')?.toggleAttribute('disabled', n < 1));
  editing = true;
  renderKey = '';
  render();
}

function cancelEdit() {
  editing = false;
  editForm = null;
  renderKey = '';
  render();
}

function saveEdit() {
  const sent = editForm.value();
  pendingSave = sent;
  if (!send({ t: 'updateSettings', ...sent })) pendingSave = null;
}

function questionEditor() {
  return h('div', { style: 'display:flex;flex-direction:column;gap:14px' },
    h('h2', null, '질문·시간 바꾸기'),
    editForm.el,
    h('div', { class: 'row' },
      h('button', { class: 'btn ghost', onclick: cancelEdit }, '취소'),
      h('button', { class: 'btn', id: 'save-q', disabled: editForm.total() < 1 || null, onclick: saveEdit }, '저장')));
}

function closeAndRebuild() {
  if (!confirm('이 방을 닫고 새로 만들까요?\n들어와 있는 사람들은 새 링크로 다시 들어와야 해요.')) return;
  send({ t: 'closeRoom' }); // 방이 닫히면 아래 onFatal 이 처음 화면(방 만들기)으로 보내 준다
}

function lobbyScreen(v) {
  return [
    h('div', { class: 'row wrap' },
      inviteButtons(v.code),
      h('a', { class: 'btn', href: `/play.html?code=${v.code}` }, icon('join', { size: 20 }), '나도 참가하기')),
    h('div', { class: 'lobby-grid' },
      h('div', { class: 'center' }, qrSvg(joinUrl(v.code)), h('p', { class: 'muted', style: 'margin-top:8px' }, 'QR을 찍거나 아래 코드를 입력하세요')),
      h('div', { style: 'display:flex;flex-direction:column;gap:14px' },
        h('p', { class: 'center muted' }, `${location.host} 에서 방 코드 입력`),
        h('div', { class: 'code', translate: 'no' }, v.code),
        h('div', { id: 'players-area' }, playersBlock(v)))),
    editing ? questionEditor() : questionSheet(v),
    phoneControlLink(),
    h('button', { class: 'btn ghost', onclick: closeAndRebuild }, '방 닫고 새로 만들기'),
  ];
}

function writingScreen(v) {
  return [
    h('div', { class: 'center' }, h('span', { class: 'step' }, '답 쓰기'), h('h1', { style: 'margin-top:10px' }, '폰으로 답을 써 주세요'), h('p', { class: 'muted' }, '다른 사람 답은 보이지 않아요')),
    timerEl(),
    h('div', { class: 'sheet' }, v.questions.map((q, i) => h('div', { style: 'font-size:1.2em' }, `${i + 1}. ${q.text}`))),
    h('div', null, h('p', { class: 'center muted', style: 'margin-bottom:14px' }, `${v.writing.doneCount}/${v.writing.total}명 제출 · 이름표를 누르면 내보낼 수 있어요`), nameTags(v, { showDone: true, onPick: kickPlayer })),
  ];
}

function guessingScreen(v) {
  const r = v.round;
  return [
    h('div', { style: 'display:flex;justify-content:space-between;align-items:center' }, h('span', { class: 'step' }, `${r.index + 1} / ${r.total}번째`), h('span', { class: 'muted' }, '폰에서 투표해 주세요')),
    timerEl(),
    h('div', { class: 'stage' },
      h('div', { class: 'q' }, r.questionText),
      slip(r.answerText),
      h('h2', { class: 'center' }, '이 답은 누가 썼을까요?'),
      voteDots(r.votedCount, r.voterTotal),
      h('p', { class: 'muted center' }, '내 답에는 투표할 수 없어요')),
    memberPanel(v),
  ];
}

function revealScreen(v) {
  const r = v.round;
  const head = [
    h('span', { class: 'step' }, `${r.index + 1} / ${r.total}번째 정답`),
    h('div', { class: 'q' }, r.questionText),
    slip(r.answerText, { compact: true }),
  ];
  if (suspenseUntil > Date.now()) {
    return [h('div', { class: 'stage' }, ...head, h('div', { class: 'wait' }, '누구의 쪽지일까요', h('i', null, '.'), h('i', null, '.'), h('i', null, '.')))];
  }
  return [
    h('div', { class: 'stage' },
      ...head,
      stamp(r.authors),
      r.authors.length > 1 && h('p', { class: 'center' }, `같은 답을 쓴 사람이 ${r.authors.length}명이에요!`),
      h('div', { class: 'card' }, tallyView(r)),
      r.correctVoters.length > 0
        ? h('div', { class: 'verdict' }, icon('check', { size: 26 }), `맞힌 사람: ${r.correctVoters.join(', ')}`)
        : h('div', { class: 'verdict no' }, '아무도 못 맞혔어요!'),
      h('div', { class: 'say' }, icon('mic', { size: 28 }), `${r.authors.map((a) => `${a.name}님`).join(', ')}, 이 답에 대해 한마디 부탁해요!`)),
    memberPanel(v),
  ];
}

function finalScreen(v) {
  const f = v.final;
  return [
    finaleTitle(),
    awardsView(f),
    h('h2', { class: 'center', style: 'margin-top:8px' }, '오늘 나온 이야기'),
    recapView(f),
    h('p', { class: 'muted center' }, '이 방의 답과 기록은 곧 모두 삭제돼요.'),
  ];
}

// ───────────── 시작 ─────────────
// 맨 끝에서 시작해야 위에서 선언한 변수들이 모두 준비된 뒤에 화면이 열린다
const saved = store.get(HOST_KEY);
saved ? enterRoom(saved) : setupScreen();
