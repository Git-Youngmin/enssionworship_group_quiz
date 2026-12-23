// 통합 테스트: 실행 중인 서버(wrangler dev 또는 배포 주소)에 WebSocket 으로 접속해 한 판을 돌린다.
//   터미널 1:  npm run dev
//   터미널 2:  npm run e2e            (기본 http://localhost:8787)
//              BASE=https://내주소.workers.dev npm run e2e
import assert from 'node:assert/strict';

const BASE = process.env.BASE ?? 'http://localhost:8787';
const WS = BASE.replace(/^http/, 'ws');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Client {
  constructor(code, label) {
    this.label = label;
    this.raw = []; // 서버가 보낸 원본 문자열 전부 (유출 검사용)
    this.view = null;
    this.errors = [];
    this.closed = null;
    this.ws = new WebSocket(`${WS}/ws/${code}`);
    this.ws.onmessage = (e) => {
      this.raw.push(e.data);
      const m = JSON.parse(e.data);
      if (m.t === 'state') this.view = m.view;
      else if (m.t === 'joined') {
        this.playerToken = m.playerToken;
        this.playerId = m.playerId;
      } else if (m.t === 'error') this.errors.push(m);
    };
    this.ws.onclose = (e) => (this.closed = e.code);
    this.opened = new Promise((res, rej) => {
      this.ws.onopen = res;
      this.ws.onerror = () => rej(new Error('연결 실패'));
    });
  }
  send(o) {
    this.ws.send(JSON.stringify(o));
  }
  async waitFor(fn, what, ms = 5000) {
    const t = Date.now();
    while (Date.now() - t < ms) {
      if (this.view && fn(this.view)) return this.view;
      await sleep(25);
    }
    throw new Error(`[${this.label}] 기다리다 시간 초과: ${what} (현재 phase=${this.view?.phase})`);
  }
}

async function connect(code, label, hello) {
  const c = new Client(code, label);
  await c.opened;
  c.send({ t: 'hello', ...hello });
  await c.waitFor(() => true, 'hello 응답');
  return c;
}

async function createRoom(body = {}) {
  const r = await fetch(`${BASE}/api/rooms`, { method: 'POST', body: JSON.stringify(body) });
  assert.equal(r.status, 201);
  return r.json();
}

let passed = 0;
const ok = (name) => console.log(`  ✓ ${name}`) || passed++;

// ───────────── 1. 방 만들기·확인 ─────────────
const { code, hostToken } = await createRoom();
assert.match(code, /^\d{4}$/);
assert.ok(hostToken.length >= 32);
ok(`방 만들기 (코드 ${code})`);

let r = await fetch(`${BASE}/api/rooms/${code}`);
assert.equal(r.status, 200);
assert.equal((await r.json()).phase, 'lobby');
r = await fetch(`${BASE}/api/rooms/0000x`);
assert.equal(r.status, 404);
ok('방 확인 API');

// ───────────── 2. 입장 ─────────────
const host = await connect(code, '진행자(큰화면)', { hostToken });
assert.equal(host.view.isHost, true);
assert.equal(host.view.questions.length, 4);

const names = ['민수', '지은', '하늘', '요셉'];
const players = [];
for (const n of names) {
  const c = await connect(code, n, {});
  c.send({ t: 'join', name: n });
  await c.waitFor((v) => v.me?.name === n, '입장');
  assert.ok(c.playerToken);
  players.push(c);
}
await host.waitFor((v) => v.players.length === 4, '입장 현황');
ok('4명 입장, 진행자 화면에 입장 현황 반영');

const dup = await connect(code, '중복', {});
dup.send({ t: 'join', name: ' 민수 ' });
await sleep(150);
assert.equal(dup.errors.at(-1)?.code, 'NAME_TAKEN');
dup.ws.close();
ok('닉네임 중복 거절');

// 참가자가 진행 조작을 시도하면 거절
players[0].send({ t: 'start' });
players[0].send({ t: 'updateSettings', guessSeconds: 10 });
await sleep(150);
assert.equal(players[0].errors.filter((e) => e.code === 'NOT_HOST').length, 2);
assert.equal(host.view.phase, 'lobby');
// hello 에 가짜 진행자 토큰
const fake = await connect(code, '가짜', { hostToken: 'x'.repeat(48) });
assert.equal(fake.view.isHost, false);
assert.ok(fake.errors.some((e) => e.code === 'BAD_HOST_TOKEN'));
fake.send({ t: 'start' });
await sleep(150);
assert.equal(host.view.phase, 'lobby');
fake.ws.close();
ok('참가자·가짜 토큰의 진행 조작 거절');

// ───────────── 2-2. 대기실에서 질문·시간 바꾸기 ─────────────
{
  const original = host.view.questions.map((q) => ({ id: q.id, text: q.text, level: q.level }));
  host.send({ t: 'updateSettings', questions: [{ text: '시험용 질문 하나' }, original[0]], writeSecondsPerQuestion: 40, guessSeconds: 20 });
  await host.waitFor((v) => v.questions.length === 2 && v.questions[0].text === '시험용 질문 하나' && v.settings.writeSecondsPerQuestion === 40 && v.settings.guessSeconds === 20, '질문 바꾸기 반영');
  await players[0].waitFor((v) => v.questions.length === 2, '참가자 화면 데이터에도 반영');
  host.errors.length = 0;
  host.send({ t: 'updateSettings', questions: [] }); // 질문이 하나도 없는 구성은 거절
  await sleep(250);
  assert.equal(host.errors.at(-1)?.code, 'BAD_QUESTIONS');
  assert.equal(host.view.questions.length, 2, '거절되면 이전 질문이 그대로');
  host.send({ t: 'updateSettings', questions: original, writeSecondsPerQuestion: 60, guessSeconds: 30 }); // 원래대로
  await host.waitFor((v) => v.questions.length === 4 && v.settings.writeSecondsPerQuestion === 60 && v.settings.guessSeconds === 30, '원래대로');
  ok('대기실에서 질문·시간 바꾸기 (참가자 데이터에 반영, 잘못된 구성은 거절)');
}

// ───────────── 3. 새로고침 후 복귀 ─────────────
const old = players[1];
const savedToken = old.playerToken;
old.ws.close();
await host.waitFor((v) => v.players.find((p) => p.name === '지은')?.connected === false, '끊김 표시');
const back = await connect(code, '지은(복귀)', { playerToken: savedToken });
assert.equal(back.view.me.name, '지은');
back.playerToken = savedToken;
back.playerId = old.playerId;
players[1] = back;
await host.waitFor((v) => v.players.find((p) => p.name === '지은')?.connected === true, '복귀 표시');
ok('끊겼다가 토큰으로 같은 사람으로 복귀');

// ───────────── 3-2. 저장 정보를 잃은 사람이 같은 닉네임으로 이어하기 ─────────────
{
  const before = players[2];
  before.send({ t: 'join', name: '하늘' }); // 이미 입장한 연결이 또 입장 시도 → 거절
  await sleep(150);
  const other = await connect(code, '하늘(저장정보 없음)', {});
  other.send({ t: 'join', name: '하늘' });
  await sleep(200);
  assert.equal(other.errors.at(-1)?.code, 'NAME_TAKEN', '접속 중이면 거절');
  before.ws.close();
  await host.waitFor((v) => v.players.find((p) => p.name === '하늘')?.connected === false, '끊김 표시');
  other.errors.length = 0;
  other.send({ t: 'join', name: '하늘' });
  await other.waitFor((v) => v.me?.name === '하늘', '이어하기');
  assert.equal(host.view.players.length, 4, '인원이 늘지 않음');
  const oldToken = before.playerToken;
  const stale = await connect(code, '옛 토큰', { playerToken: oldToken });
  assert.ok(stale.errors.some((e) => e.code === 'BAD_TOKEN'), '옛 토큰은 무효');
  stale.ws.close();
  other.playerId = before.playerId;
  players[2] = other;
  ok('저장 정보를 잃은 사람이 같은 닉네임으로 이어하기 (접속 중이면 거절, 옛 토큰 무효)');
}

// ───────────── 3-2b. 같은 사람의 두 연결을 거의 동시에 닫아도 끊김으로 처리 ─────────────
{
  const owner = players[3]; // 요셉
  const t1 = await connect(code, '요셉-탭1', { playerToken: owner.playerToken });
  const t2 = await connect(code, '요셉-탭2', { playerToken: owner.playerToken });
  owner.ws.close(); // 원래 연결도 닫는다
  await sleep(300);
  assert.equal(host.view.players.find((p) => p.name === '요셉').connected, true, '열린 연결이 남아 있으면 접속 중');
  t1.ws.close();
  t2.ws.close(); // 마지막 두 연결을 연달아 닫는다
  await host.waitFor((v) => v.players.find((p) => p.name === '요셉')?.connected === false, '두 연결이 동시에 닫혀도 끊김 처리');
  const back2 = await connect(code, '요셉(복귀)', { playerToken: owner.playerToken });
  back2.playerToken = owner.playerToken;
  back2.playerId = owner.playerId;
  players[3] = back2;
  await host.waitFor((v) => v.players.find((p) => p.name === '요셉')?.connected === true, '복귀 표시');
  ok('같은 사람의 연결 여러 개: 하나라도 열려 있으면 접속 중, 모두 닫히면 끊김');
}

// ───────────── 3-3. 메시지 속도 제한 ─────────────
{
  const spam = await connect(code, '연타', {});
  for (let i = 0; i < 60; i++) spam.send({ t: 'vote', roundIndex: 0, targetId: 'p1' });
  await sleep(500);
  assert.ok(spam.errors.some((e) => e.code === 'RATE_LIMIT'), '너무 빠르면 안내');
  assert.equal(host.view.phase, 'lobby');
  spam.ws.close();
  ok('메시지를 너무 빨리 보내면 제한 안내 (다른 사람은 영향 없음)');
}

// ───────────── 4. 한 판 진행 ─────────────
host.send({ t: 'start' });
await Promise.all(players.map((p) => p.waitFor((v) => v.phase === 'writing', 'writing')));
const secrets = [];
players.forEach((p, i) => {
  const answers = {};
  for (const q of p.view.questions) {
    const t = `비밀답${i}-${q.id}`;
    secrets.push(t);
    answers[q.id] = t;
  }
  p.send({ t: 'submitAnswers', answers });
});
await Promise.all(players.map((p) => p.waitFor((v) => v.phase === 'guessing', 'guessing')));
ok('모두 제출하면 자동으로 투표 단계');

const everyone = [host, ...players];
let leaks = 0;
for (let round = 0; round < 4; round++) {
  await Promise.all(everyone.map((c) => c.waitFor((v) => v.phase === 'guessing' && v.round.index === round, `round ${round}`)));
  const text = host.view.round.answerText;
  // 투표 단계 화면에는 작성자 관련 키가 전혀 없어야 한다
  for (const c of everyone) {
    const json = JSON.stringify(c.view);
    if (/author/i.test(json) || /token/i.test(json) || json.includes(hostToken)) leaks++;
    for (const s of secrets) if (s !== text && json.includes(s)) leaks++;
  }
  const mineIdx = players.findIndex((p) => p.view.round.isMine);
  assert.ok(mineIdx >= 0, '작성자 본인에게만 isMine=true');
  assert.equal(players.filter((p) => p.view.round.isMine).length, 1);
  // 나머지는 모두 작성자를 지목
  const target = players[mineIdx].playerId;
  players.forEach((p, i) => i !== mineIdx && p.send({ t: 'vote', roundIndex: round, targetId: target }));
  await host.waitFor((v) => v.phase === 'reveal', `reveal ${round}`);
  assert.equal(host.view.round.authors[0].id, target);
  assert.equal(host.view.round.correctVoters.length, 3);
  host.send({ t: 'next' });
}
assert.equal(leaks, 0, '투표 단계 화면에 작성자 정보 유출');
await host.waitFor((v) => v.phase === 'final', 'final');
ok('4라운드 진행 → 최종 화면 (투표 단계 화면에서 작성자 정보 유출 0건)');

// 지금까지 서버가 보낸 원본 메시지 중 reveal/final 이전에 작성자가 새지 않았는지 전수 검사
// (reveal 메시지에는 author 가 있어야 하므로, guessing 상태의 state 메시지만 본다)
for (const c of everyone) {
  for (const raw of c.raw) {
    const m = JSON.parse(raw);
    if (m.t === 'state' && m.view.phase === 'guessing') {
      assert.ok(!/author/i.test(raw), `[${c.label}] guessing 메시지에 author`);
    }
  }
}
ok('서버가 보낸 guessing 단계 원본 메시지 전수 검사');

assert.ok(host.view.final.awards.length >= 1);
assert.ok(!('ranking' in host.view.final));
ok('어워드 표시');

// ───────────── 5. 타이머(alarm) ─────────────
const room2 = await createRoom({
  questions: [{ id: 'a', text: '타이머 시험 질문' }],
  settings: { writeSecondsPerQuestion: 20, guessSeconds: 10, roundCount: 'all' },
});
const h2 = await connect(room2.code, 'h2', { hostToken: room2.hostToken });
const a = await connect(room2.code, 'a', {});
const b = await connect(room2.code, 'b', {});
a.send({ t: 'join', name: 'A' });
b.send({ t: 'join', name: 'B' });
const c3 = await connect(room2.code, 'c', {});
c3.send({ t: 'join', name: 'C' });
await h2.waitFor((v) => v.players.length === 3, '입장');
h2.send({ t: 'start' });
await a.waitFor((v) => v.phase === 'writing', 'writing');
a.send({ t: 'submitAnswers', answers: { a: '시간이 지나면 넘어감' } });
b.send({ t: 'saveDraft', answers: { a: '제출은 안 누른 답' } }); // B 는 임시 저장만 하고 제출하지 않음
const t0 = Date.now();
await a.waitFor((v) => v.phase === 'guessing', 'alarm → guessing', 30000);
const sec = (Date.now() - t0) / 1000;
assert.ok(sec > 15 && sec < 25, `writing 20초 마감에 맞춰 넘어가야 함 (${sec.toFixed(1)}초)`);
ok(`alarm: 제한 시간(20초) 후 자동으로 투표 단계 (${sec.toFixed(1)}초)`);
assert.equal(a.view.round.total, 2, '제출을 안 누른 답도 문제에 들어감');
ok('임시 저장만 한 답도 마감되면 게임에 반영');
const cId = c3.playerId;
h2.send({ t: 'kick', playerId: cId });
await h2.waitFor((v) => v.players.length === 2, '게임 중 내보내기');
await sleep(500);
assert.ok(c3.errors.some((e) => e.code === 'KICKED'));
ok('게임 중에도 진행자가 내보낼 수 있음');
await a.waitFor((v) => v.phase === 'reveal', 'alarm → reveal', 20000);
ok('alarm: 투표 제한 시간(10초) 후 자동으로 정답 공개');

// ───────────── 6. 방 삭제 ─────────────
h2.send({ t: 'closeRoom' });
const until = async (fn, what, ms = 8000) => {
  const t = Date.now();
  while (Date.now() - t < ms) { if (fn()) return; await sleep(50); }
  throw new Error(`시간 초과: ${what}`);
};
await until(() => a.closed != null, '참가자 연결 종료');
assert.equal(a.closed, 4001);
r = await fetch(`${BASE}/api/rooms/${room2.code}`);
assert.equal(r.status, 404);
const ghost = new Client(room2.code, 'ghost');
await ghost.opened;
await until(() => ghost.errors.length > 0, '없는 방 안내');
assert.equal(ghost.errors.at(-1)?.code, 'NO_ROOM');
ok('방 삭제: 연결 종료 안내, 방 조회 404, 재접속 불가');

// 삭제된 코드로 새 방을 다시 만들 수 있는지 (코드 재사용) 는 4자리 난수라 직접 확인하지 않음

console.log(`\n통합 테스트 ${passed}개 항목 통과`);
for (const c of [host, ...players, h2, a, b, ghost]) {
  try {
    c.ws.close();
  } catch {}
}
process.exit(0);
