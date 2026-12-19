// 진행자 화면 시험: 대기실에서 질문·시간 바꾸기, 방 닫고 새로 만들기
//   npm run dev 를 켜 둔 상태에서:  npm run ui      (배포 주소: BASE=https://… npm run ui)
const { createRequire } = require('node:module');
const { chromium } = createRequire(__filename)('playwright');
const BASE = process.env.BASE || 'http://localhost:8787';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (ok, m) => { console.log(`${ok ? '✓' : '✗'} ${m}`); if (!ok) process.exitCode = 1; };

(async () => {
  const proxy = process.env.HTTPS_PROXY && !/localhost/.test(BASE) ? { server: process.env.HTTPS_PROXY } : undefined;
  const browser = await chromium.launch({ proxy });
  const mk = (w = 390, h = 780) => browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: w, height: h }, isMobile: w < 600, hasTouch: w < 600, locale: 'ko-KR' });
  const createRoom = async (ctx) => {
    const host = await ctx.newPage();
    await host.goto(`${BASE}/host.html`);
    await host.getByRole('button', { name: '방 만들기', exact: true }).click();
    await host.locator('.code').waitFor();
    return { host, code: (await host.locator('.code').textContent()).trim() };
  };
  const join = async (ctx, code, name) => {
    const p = await ctx.newPage();
    await p.goto(`${BASE}/play.html?code=${code}`);
    await p.locator('#nick').fill(name);
    await p.getByRole('button', { name: '들어가기' }).click();
    await p.getByText('어서 오세요').waitFor();
    return p;
  };

  // ── 1. 질문 바꾸기 ──
  const hostCtx = await mk(1280, 1000);
  const { host, code } = await createRoom(hostCtx);
  log((await host.getByText('1. 요즘 가장 많이 쓰는 앱은?').count()) === 1 && (await host.getByText('답 쓰기 문항당 60초 · 투표 문제당 30초').count()) === 1, '대기실에 질문 4개와 시간이 보임');
  await host.getByRole('button', { name: '질문·시간 바꾸기' }).click();
  await host.getByRole('heading', { name: '질문·시간 바꾸기' }).waitFor();
  log((await host.getByRole('checkbox', { checked: true }).count()) === 4, '편집 화면에 현재 질문 4개가 체크되어 있음');

  await host.getByRole('checkbox', { name: /가장 많이 쓰는 앱/ }).uncheck();
  const custom = host.getByLabel('직접 질문 추가');
  await custom.fill('가장 좋아하는 간식은?');
  await custom.press('Enter');
  await host.locator('select').nth(0).selectOption('40');
  log((await host.getByText('4/5개 선택').count()) === 1, '앱 질문을 빼고 직접 질문을 넣어 4개 유지');

  // 편집하는 도중에 누가 들어와도 쓰던 글자와 포커스가 사라지지 않는다
  await custom.fill('아직 추가 안 한 글자');
  await custom.focus();
  const ctxA = await mk();
  const pA = await join(ctxA, code, '민수');
  await host.getByText('입장한 사람 1명').waitFor();
  const kept = (await custom.inputValue()) === '아직 추가 안 한 글자';
  const stillFocused = await custom.evaluate((el) => el === document.activeElement);
  log(kept && stillFocused, '편집 중 참가자가 들어와도 입력 글자와 포커스가 그대로');
  await custom.fill('');

  await host.getByRole('button', { name: '저장', exact: true }).click();
  await host.getByRole('heading', { name: '질문·시간 바꾸기' }).waitFor({ state: 'detached' });
  const sheetText = await host.locator('.sheet').innerText();
  log(sheetText.includes('가장 좋아하는 간식은?') && !sheetText.includes('가장 많이 쓰는 앱은?') && sheetText.includes('문항당 40초'), '저장하면 대기실 목록과 시간이 바뀜');

  // 바뀐 질문으로 실제 게임이 시작됨
  const ctxB = await mk();
  const pB = await join(ctxB, code, '지은');
  await host.getByText('입장한 사람 2명').waitFor();
  await host.getByRole('button', { name: '시작하기' }).click();
  await pA.getByRole('button', { name: '제출하기' }).waitFor();
  const writing = await pA.locator('body').innerText();
  await pA.waitForFunction(() => /\d/.test(document.querySelector('.timer .num')?.textContent ?? '')); // 타이머 숫자가 채워질 때까지 기다림
  const timerNum = Number(await pA.locator('.timer .num').textContent());
  log(writing.includes('가장 좋아하는 간식은?') && !writing.includes('가장 많이 쓰는 앱은?'), '참가자의 답 쓰기 화면에 바뀐 질문이 나옴');
  log(timerNum > 150 && timerNum <= 160, `답 쓰기 시간이 바뀐 시간으로 적용됨 (질문 4개 × 40초, 남은 시간 ${timerNum}초)`);

  // ── 2. 취소, 방 닫고 새로 만들기 ──
  const host2Ctx = await mk(1280, 1000);
  const { host: host2, code: code2 } = await createRoom(host2Ctx);
  await host2.getByRole('button', { name: '질문·시간 바꾸기' }).click();
  await host2.getByRole('checkbox', { name: /절대 못 먹는/ }).uncheck();
  await host2.getByRole('button', { name: '취소' }).click();
  await host2.getByRole('heading', { name: '질문·시간 바꾸기' }).waitFor({ state: 'detached' });
  log((await host2.getByText('2. 절대 못 먹는 음식은?').count()) === 1, '취소하면 바꾼 내용이 버려지고 원래 질문이 그대로');

  const ctxC = await mk();
  const pC = await join(ctxC, code2, '하늘');
  host2.once('dialog', (d) => d.accept());
  await host2.getByRole('button', { name: '방 닫고 새로 만들기' }).click();
  await host2.getByRole('heading', { name: '진행자: 방 만들기' }).waitFor({ timeout: 8000 });
  log(true, '방 닫고 새로 만들기: 진행자는 방 만들기 화면으로 돌아감');
  await pC.getByText('방이 닫혔어요').waitFor({ timeout: 8000 });
  log(true, '참가자 화면에는 "방이 닫혔어요" 안내');
  const gone = await fetch(`${BASE}/api/rooms/${code2}`);
  log(gone.status === 404, `이전 방은 삭제됨 (조회 ${gone.status})`);

  await browser.close();
})().catch((e) => { console.error('실패:', e.message); process.exit(1); });
