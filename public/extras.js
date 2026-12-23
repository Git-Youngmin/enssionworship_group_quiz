// 진행을 돕는 부가 기능: 화면 꺼짐 방지, 효과음
import { h, icon, store } from './common.js';

// ───────────── 화면 꺼짐 방지 (진행자 화면) ─────────────
// 지원하지 않는 브라우저에서는 아무 일도 하지 않는다.
let lock = null;
let wanted = false;
let asking = false;

async function acquire() {
  if (!wanted || lock || asking || !navigator.wakeLock || document.visibilityState !== 'visible') return;
  asking = true;
  try {
    lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => { lock = null; });
  } catch {
    // 배터리 절약 모드 등에서는 거절될 수 있다
  }
  asking = false;
}
document.addEventListener('visibilitychange', acquire); // 화면으로 돌아오면 다시 건다

export function keepAwake(on) {
  wanted = on;
  if (on) return acquire();
  lock?.release().catch(() => {});
  lock = null;
}

// ───────────── 효과음 (음원 파일 없이 브라우저에서 직접 만든다) ─────────────
const SOUND_KEY = 'jinquiz.sound';
let ctx = null;
const enabled = () => store.get(SOUND_KEY) === true; // 기본은 꺼짐

function audio() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  ctx ??= new Ctx();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}
// 새로고침 뒤에는 화면을 한 번 눌러야 소리를 낼 수 있다
document.addEventListener('pointerdown', () => enabled() && audio(), { passive: true });

function tone(freq, start, length, { type = 'sine', gain = 0.25, endFreq } = {}) {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + start;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, t + length);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(g).connect(c.destination);
  osc.start(t);
  osc.stop(t + length + 0.05);
}

/** 도장 "쿵" */
export function playStamp() {
  if (!enabled()) return;
  tone(160, 0, 0.22, { gain: 0.6, endFreq: 55 });
  tone(900, 0, 0.05, { type: 'square', gain: 0.08 });
}

/** 어워드 팡파르 */
export function playFanfare() {
  if (!enabled()) return;
  [523, 659, 784].forEach((f, i) => tone(f, i * 0.16, 0.22, { type: 'triangle' }));
  tone(1047, 0.48, 0.7, { type: 'triangle', gain: 0.3 });
}

/** 소리 켜기/끄기 버튼 */
export function soundToggle() {
  const label = () => [icon(enabled() ? 'speaker' : 'mute', { size: 20 }), enabled() ? '효과음 켜짐' : '효과음 꺼짐'];
  const btn = h('button', { class: 'btn ghost sound', 'aria-pressed': String(enabled()), onclick: () => {
    store.set(SOUND_KEY, !enabled());
    btn.setAttribute('aria-pressed', String(enabled()));
    btn.replaceChildren(...label());
    playStamp(); // 켜면 바로 들려 준다
  } }, label());
  return btn;
}
