// 폰 화면 흐름 시험: 초대 링크 복사, 같은 탭에서 참가, 진행자 화면 오가기, 닉네임 이어하기 (카카오톡 인앱 브라우저 접속 정보 흉내)
//   npm run dev 를 켜 둔 상태에서:  npm run ui      (배포 주소: BASE=https://… npm run ui)
const { createRequire } = require('node:module');
const { chromium } = createRequire(__filename)('playwright');
const BASE = process.env.BASE || 'http://localhost:8787';
const UA = 'Mozilla/5.0 (Linux; Android 13; SM-S918N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36;KAKAOTALK 2510230';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (ok, m) => { console.log(`${ok ? '✓' : '✗'} ${m}`); if (!ok) process.exitCode = 1; };
(async () => {
  const proxy = process.env.HTTPS_PROXY && !/localhost/.test(process.env.BASE||'localhost') ? { server: process.env.HTTPS_PROXY } : undefined;
  const browser = await chromium.launch({ proxy });
  const mk = () => browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, userAgent: UA, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, locale: 'ko-KR', permissions: ['clipboard-read', 'clipboard-write'] });
  const hostCtx = await mk();
  const host = await hostCtx.newPage();
  await host.goto(`${BASE}/host.html`);
  await host.getByRole('button', { name: '방 만들기' }).click();
  await host.locator('.code').waitFor();
  const code = (await host.locator('.code').textContent()).trim();

  // 초대 링크 복사
  await host.getByRole('button', { name: /초대 링크 복사/ }).click();
  const clip = await host.evaluate(() => navigator.clipboard.readText());
  log(clip.includes(`${BASE}/play.html?code=${code}`) && clip.includes(code), `초대 링크 복사 → 클립보드: ${JSON.stringify(clip)}`);
  await host.evaluate(() => window.scrollTo(0, 0));
  await sleep(300);
  if (process.argv[2]) await host.screenshot({ path: `${process.argv[2]}/host-lobby-invite.png` });

  // 같은 탭에서 참가
  let pagesBefore = hostCtx.pages().length;
  await host.getByRole('link', { name: /나도 참가하기/ }).click();
  await host.getByPlaceholder('닉네임').waitFor();
  console.log('   진단: 탭 수', pagesBefore, '->', hostCtx.pages().length, '주소', host.url());
  log(hostCtx.pages().length === pagesBefore && /\/play(\.html)?\?/.test(host.url()), '"나도 참가하기"가 새 탭 없이 같은 탭에서 열림');
  await host.getByPlaceholder('닉네임').fill('방장');
  await host.getByRole('button', { name: '들어가기' }).click();
  await host.getByText('어서 오세요').waitFor();
  log((await host.getByRole('button', { name: /시작하기/ }).count()) > 0, '같은 탭의 참가 화면에 진행 조작 버튼');
  log((await host.getByRole('link', { name: /진행자 화면 보기/ }).count()) > 0, '"진행자 화면 보기" 링크');
  if (process.argv[2]) await host.screenshot({ path: `${process.argv[2]}/host-as-player.png` });
  await host.getByRole('link', { name: /진행자 화면 보기/ }).click();
  await host.waitForURL(/\/host(\.html)?$/);
  await host.locator('.code').waitFor();
  await host.getByText('방장').first().waitFor();
  log(/\/host(\.html)?$/.test(host.url()), '진행자 화면으로 돌아오면 방장이 참가자 목록에 있음');

  // 닉네임 이어하기 (실제 화면): 저장 정보를 지우고 같은 닉네임으로
  const pc = await mk(); const p = await pc.newPage();
  await p.goto(`${BASE}/play.html?code=${code}`);
  await p.getByPlaceholder('닉네임').fill('지은');
  await p.getByRole('button', { name: '들어가기' }).click();
  await p.getByText('어서 오세요').waitFor();
  const pc2 = await mk(); const q = await pc2.newPage();       // 다른 기기처럼 저장 정보 없이
  await q.goto(`${BASE}/play.html?code=${code}`);
  await q.getByPlaceholder('닉네임').fill('지은');
  await q.getByRole('button', { name: '들어가기' }).click();
  await sleep(700);
  log((await q.getByText('같은 닉네임으로 참가 중').count()) > 0, '접속 중인 닉네임으로 들어가면 안내 문구');
  await p.goto('about:blank'); // 원래 폰 화면을 닫음(깔끔한 종료)
  const t0 = Date.now(); let ok = false;
  while (Date.now() - t0 < 25000 && !ok) {
    await sleep(1000);
    await q.getByRole('button', { name: '들어가기' }).click().catch(() => {});
    ok = (await q.getByText('어서 오세요').count()) > 0;
  }
  log(ok, `원래 폰 연결이 끊긴 뒤에는 같은 닉네임으로 이어서 참가 (${((Date.now() - t0) / 1000).toFixed(0)}초 후)`);
  await browser.close();
})().catch((e) => { console.error('실패:', e.message); process.exit(1); });
