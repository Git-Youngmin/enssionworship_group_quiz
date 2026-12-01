// 접근성·입력 시험: 라벨 연결, 인라인 오류와 포커스 이동, 포커스 테두리, 화면 전환 안내(aria-live)
//   npm run dev 를 켜 둔 상태에서:  npm run ui      (배포 주소: BASE=https://… npm run ui)
const { createRequire } = require('node:module');
const { chromium } = createRequire(__filename)('playwright');
const BASE = process.env.BASE || 'http://localhost:8787';
const OUT = process.argv[2];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (ok, m) => { console.log(`${ok ? '✓' : '✗'} ${m}`); if (!ok) process.exitCode = 1; };
(async () => {
  const proxy = process.env.HTTPS_PROXY && !/localhost/.test(BASE) ? { server: process.env.HTTPS_PROXY } : undefined;
  const browser = await chromium.launch({ proxy });
  const mk = () => browser.newContext({ ignoreHTTPSErrors: true, isMobile: true, hasTouch: true, viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, locale: 'ko-KR' });
  const { code } = await (await fetch(`${BASE}/api/rooms`, { method: 'POST', body: '{}' })).json();

  // 1) 닉네임 화면: 라벨 연결, 빈 값 오류가 입력칸 아래에 뜨고 포커스가 입력칸으로 이동
  const c1 = await mk(); const p1 = await c1.newPage();
  await p1.goto(`${BASE}/play.html?code=${code}`);
  await p1.locator('#nick').waitFor();
  const labelFor = await p1.locator('label[for="nick"]').count();
  log(labelFor === 1, '닉네임 입력칸에 라벨이 연결됨 (label for)');
  await p1.getByRole('button', { name: '들어가기' }).click();
  await sleep(200);
  const errText = await p1.locator('#nick-err').textContent();
  const focused = await p1.evaluate(() => document.activeElement?.id);
  log(/닉네임을 입력/.test(errText) && focused === 'nick', `빈 닉네임: 입력칸 아래 오류 "${errText}" + 포커스 이동(${focused})`);
  log((await p1.locator('.toast').count()) === 0, '이때 토스트는 뜨지 않음');

  // 2) 같은 닉네임 중복: 서버 오류도 입력칸 아래에
  const c0 = await mk(); const p0 = await c0.newPage();
  await p0.goto(`${BASE}/play.html?code=${code}`);
  await p0.locator('#nick').fill('첫째'); await p0.getByRole('button', { name: '들어가기' }).click(); await p0.getByText('어서 오세요').waitFor();
  await p1.locator('#nick').fill('첫째'); await p1.getByRole('button', { name: '들어가기' }).click();
  await sleep(500);
  const dupErr = await p1.locator('#nick-err').textContent();
  log(/참가 중인 사람/.test(dupErr), `중복 닉네임: 입력칸 아래 안내 "${dupErr.slice(0, 22)}…"`);
  // 입력을 고치면 오류가 사라짐
  await p1.locator('#nick').fill('둘째');
  log((await p1.locator('#nick-err').textContent()) === '', '글자를 고치면 오류 문구가 사라짐');
  await p1.locator('#nick').press('Tab'); await p1.locator('#nick').focus();
  await p1.locator('#nick').fill('첫째'); await p1.getByRole('button', { name: '들어가기' }).click(); await sleep(400);
  if (OUT) await p1.screenshot({ path: `${OUT}/a11y-nick-error.png` });

  // 3) 키보드 포커스: 입력칸·버튼에 잉크색 포커스 테두리
  const ring = await p1.evaluate(() => { const el = document.getElementById('nick'); el.focus(); const cs = getComputedStyle(el); return `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}`; });
  log(/solid 3px rgb\(91, 58, 30\)/.test(ring), `입력칸 포커스 테두리: ${ring}`);
  const btnRing = await p1.evaluate(() => { const b = document.querySelector('button.btn'); b.focus({ focusVisible: true }); const cs = getComputedStyle(b); return `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}`; });
  log(/solid 3px rgb\(91, 58, 30\)/.test(btnRing), `버튼 포커스 테두리: ${btnRing}`);

  // 4) 화면 속성
  const meta = await p1.evaluate(() => ({ cs: getComputedStyle(document.documentElement).colorScheme, tap: getComputedStyle(document.querySelector('button')).touchAction, spell: document.getElementById('nick').getAttribute('spellcheck') }));
  log(meta.cs === 'light' && meta.tap === 'manipulation' && meta.spell === 'false', `color-scheme=${meta.cs}, touch-action=${meta.tap}, spellcheck=${meta.spell}`);

  // 5) 단계가 바뀌면 보이지 않는 안내 영역(aria-live)이 갱신됨
  const live = await p0.locator('#live').textContent();
  log(/대기실/.test(live), `스크린 리더 안내 영역: "${live}"`);
  await browser.close();
})().catch((e) => { console.error('실패:', e.message); process.exit(1); });
