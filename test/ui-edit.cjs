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
  // 앱이 화면 꺼짐 방지를 요청하는지, 효과음을 만드는지 세어 본다
  await hostCtx.addInitScript(() => {
    window.__wake = 0;
    window.__osc = 0;
    if (navigator.wakeLock) {
      const request = navigator.wakeLock.request.bind(navigator.wakeLock);
      navigator.wakeLock.request = (type) => { window.__wake += 1; return request(type); };
    }
    const create = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () { window.__osc += 1; return create.call(this); };
  });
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
  log((await host.getByText('4/10개 선택').count()) === 1, '앱 질문을 빼고 직접 질문을 넣어 4개 유지');
  await host.locator('select[name="rounds"]').selectOption('all');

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
  log(sheetText.includes('문제 수 참가자 수만큼'), '문제 수 선택이 저장됨');

  // 바뀐 질문으로 실제 게임이 시작됨
  const ctxB = await mk();
  const pB = await join(ctxB, code, '지은');
  await host.getByText('입장한 사람 2명').waitFor();
  log(await host.getByRole('button', { name: '시작하기' }).isDisabled(), '2명으로는 시작 버튼이 눌리지 않음');

  // 이름표를 눌러 내보내기
  const ctxX = await mk();
  const pX = await join(ctxX, code, '잘못옴');
  host.once('dialog', (d) => d.accept());
  await host.getByRole('button', { name: '잘못옴 내보내기' }).click();
  await pX.getByText('진행자가 방에서 내보냈어요').waitFor({ timeout: 8000 });
  await host.getByText('입장한 사람 2명').waitFor();
  log(true, '이름표를 눌러 내보내면 그 사람 화면에 안내가 뜨고 목록에서 빠짐');

  const ctxD = await mk();
  const pD = await join(ctxD, code, '하늘');
  await host.getByText('입장한 사람 3명').waitFor();
  await host.getByRole('button', { name: '시작하기' }).click();
  await pA.getByRole('button', { name: '제출하기' }).waitFor();
  const writing = await pA.locator('body').innerText();
  await pA.waitForFunction(() => /\d/.test(document.querySelector('.timer .num')?.textContent ?? '')); // 타이머 숫자가 채워질 때까지 기다림
  const timerNum = Number(await pA.locator('.timer .num').textContent());
  log(writing.includes('가장 좋아하는 간식은?') && !writing.includes('가장 많이 쓰는 앱은?'), '참가자의 답 쓰기 화면에 바뀐 질문이 나옴');
  log(timerNum > 150 && timerNum <= 160, `답 쓰기 시간이 바뀐 시간으로 적용됨 (질문 4개 × 40초, 남은 시간 ${timerNum}초)`);

  // 쓰기만 하고 제출하지 않아도 새로고침·마감에서 사라지지 않는다
  await pA.locator('textarea').first().fill('안 누른 답');
  await pA.reload();
  await pA.locator('textarea').first().waitFor();
  log((await pA.locator('textarea').first().inputValue()) === '안 누른 답', '새로고침해도 쓰던 답이 남음');
  await host.getByRole('button', { name: '지금 마감' }).click();
  await pA.getByText('마감됐어요. 쓰던 답을 그대로 냈어요.').waitFor({ timeout: 8000 });
  log((await pA.locator('.slip').count()) === 1, '제출을 안 눌러도 마감 때 답이 반영되고 안내가 뜸');

  // 투표할 때 형광펜이 실제로 칠해지는 움직임
  let voter = pB;
  for (const p of [pA, pB, pD]) if (await p.locator('.cand').count()) { voter = p; break; }
  await voter.locator('.cand').first().click();
  await voter.locator('.cand.sel').waitFor();
  const painted = await voter.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.cand.sel'), '::before').transform).a);
  log(painted < 1, `고른 직후 형광펜이 칠해지는 중 (진행 ${painted.toFixed(2)})`);

  // 효과음 버튼과 화면 꺼짐 방지
  const sound = host.getByRole('button', { name: /효과음/ });
  log((await sound.getAttribute('aria-pressed')) === 'false', '효과음은 기본으로 꺼져 있음');
  await sound.click();
  log((await sound.getAttribute('aria-pressed')) === 'true' && (await sound.textContent()).includes('켜짐'), '누르면 효과음이 켜짐');
  log((await host.evaluate(() => window.__osc)) > 0, '효과음을 켜면 실제로 소리를 만듦');
  log((await host.evaluate(() => window.__wake)) > 0, '진행자 화면이 화면 꺼짐 방지를 요청함');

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

  // ── 3. 질문 10개 ──
  const bigCtx = await mk(1280, 1000);
  const big = await bigCtx.newPage();
  await big.goto(`${BASE}/host.html`);
  await big.locator('.qitem').first().waitFor();
  const boxes = big.locator('.qitem input');
  for (let i = 0; i < (await boxes.count()) && (await big.getByRole('checkbox', { checked: true }).count()) < 10; i++) await boxes.nth(i).check();
  log((await big.getByText('10/10개 선택').count()) === 1, '질문을 10개까지 고를 수 있음');
  await big.locator('.qitem input:not(:checked)').first().click();
  log((await big.getByRole('checkbox', { checked: true }).count()) === 10, '11번째는 골라지지 않음');
  await big.getByRole('button', { name: '방 만들기', exact: true }).click();
  await big.locator('.code').waitFor();
  const bigCode = (await big.locator('.code').textContent()).trim();
  const narrow = [];
  for (const n of ['가', '나', '다']) narrow.push(await join(await mk(320, 700), bigCode, n));
  await big.getByRole('button', { name: '시작하기' }).click();
  await narrow[0].getByRole('button', { name: '제출하기' }).waitFor();
  const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  log((await narrow[0].locator('textarea').count()) === 10 && (await overflow(narrow[0])) <= 0, '좁은 폰(320px)에서 답 쓰기 칸 10개, 가로 스크롤 없음');
  for (const [who, p] of narrow.entries()) {
    for (let i = 0; i < 10; i++) await p.locator('textarea').nth(i).fill(`${who}번의 ${i}번 답`);
    await p.getByRole('button', { name: '제출하기' }).click();
  }
  await narrow[0].getByText('1 / 10번째').waitFor({ timeout: 10000 });
  log(true, '문제 10개로 게임이 시작됨');

  await browser.close();
})().catch((e) => { console.error('실패:', e.message); process.exit(1); });
