/* 펜 입력
   - 손가락(터치)으로는 그리지 않습니다. 펜(태블릿)과 마우스(교실 PC·전자칠판)로만 씁니다(사용자 결정).
     손가락은 두 손가락 확대·이동에만 씁니다(board/view.js).
   - 펜의 필압 0인 점은 버립니다. 펜을 떼는 순간 들어오는 이 점들이 선 끝을 늘입니다(0-A).
   - 필압은 앞 점과 섞어 고르고(이동 평균), 아주 약한 필압도 PRESSURE_MIN 아래로는 내리지 않습니다.
     필압 값이 점마다 오르내리면 선이 구슬 꿴 것처럼 굵었다 가늘었다 해 끊겨 보였습니다(0.15.0).
   - 예측 그리기는 쓰지 않습니다(기본값 끔).
   - 그리는 동안에는 새 조각만 덧그리고(빠름), 펜을 떼면 main.js가 완성 모양으로 바꿉니다.
   모드
   - draw : 펜 선
   - erase: 빨간 점선 고리. 펜을 떼면 main.js가 고리 안의 선을 지웁니다.
   - laser: 레이저 잔상(진행 중 층에는 그리지 않습니다)
   - select: 선택 상자 안을 누르면 옮기기(move), 밖을 누르면 파란 점선 고리로 묶기(pick)
   지우개 끝(0.16.0)
   - 지우개 끝으로 대면, 지금 도구와 상관없이 그 획만 고리 지우개(erase)가 됩니다.
     펜을 대는 순간의 상태로 정합니다. 웹 표준(Pointer Events)에서 지우개 끝은 button 5·buttons 32입니다.
   - 갤럭시탭 S11의 S펜 버튼은 브라우저에 신호가 오지 않습니다(0-A, 0.16.0, 0.17.1 시험). 에어 커맨드를 끌 수 없습니다.
     0.17.0에서는 '종류 모름' 메뉴 열기 신호(contextmenu)를 버튼으로 보고 지우개를 켰지만, 0.17.1 기록에서
     버튼을 눌러도 이 신호가 오지 않아, 펜을 가만히 대고 있을 때의 길게 누르기 신호로 판단하고 0.17.2에서 뺐습니다.
     (그대로 두면 펜을 멈췄다 뗀 뒤 3초 안에 쓴 글씨가 지우개가 될 수 있었습니다.)
   S펜 버튼을 누른 채 쓰기(0.18.2)
   - 버튼을 누른 채 쓰면 지우개도 펜도 되지 않았습니다. 버튼 신호가 펜 옆 버튼(button 2·buttons 2)으로 오든,
     마우스 오른쪽 버튼으로 오든 보통 펜 선으로 그립니다(버튼으로 지우개를 켜지 않습니다).
   - 펜을 대는 신호(pointerdown) 없이 누른 채 움직이는 신호만 와도 그 자리부터 선을 시작합니다.
   - 긋던 펜 선이 '입력 취소'(pointercancel)되면 버리지 않고 그때까지 그은 선을 남깁니다.
   꾹 눌러 지우기(0.18.0)
   - 펜(또는 마우스)으로 선을 긋기 시작한 자리에서 HOLD_MOVE 안쪽으로만 움직이며 HOLD_MS 동안 누르고 있으면,
     그 획이 고리 지우개로 바뀝니다. 누른 자리에 찍힌 점은 지우고 빨간 원을 보여 주며, 펜을 떼면 원래 도구로 돌아옵니다.
   - 획을 시작할 때만 봅니다. 한 번 HOLD_MOVE 넘게 움직이면 그 획에서는 다시 보지 않으므로,
     글씨를 쓰다가 펜을 멈추고 생각해도 지우개가 되지 않습니다. */

import { previewWidth, previewColor } from './ink.js';
import { baseColor } from './backgrounds.js';

const r5 = (n) => Math.round(n * 1e5) / 1e5;
const PRESSURE_SMOOTH = 0.35;   // 새 필압을 얼마나 반영할지(작을수록 고르게, 대신 굵기 변화가 늦게 따라옵니다)
const PRESSURE_MIN = 0.15;      // 이보다 약하게 눌러도 이 필압으로 그립니다
const LASSO_COLOR = { erase: '#ff6b6b', pick: '#5aa9ff' };

const HOLD_MS = 500;            // 이만큼 누르고 있으면 지우개로 바꿉니다(밀리초)
const HOLD_MOVE = 8;            // 누른 자리에서 이만큼(CSS 화소) 넘게 움직이면 꾹 누르기로 보지 않습니다
const HOLD_RING = 14;           // 지우개로 바뀐 자리에 보여 줄 빨간 원의 반지름(CSS 화소)

const NO_RELAY = { begin() {}, point() {}, end() {} };

/* 지우개 끝인지 */
const isEraserTip = (e) => e.pointerType === 'pen' && ((e.buttons & 32) !== 0 || e.button === 5);

/* relay: 긋고 있는 선·레이저를 교실 PC로 실시간 보내는 곳(share.js). 공유를 끄면 아무것도 하지 않습니다. */
/* holdErase: 꾹 눌러 지우기를 쓸지(설정). */
export function attachInput({ host, board, laser, getMode, getStyle, onCommit, onErase, onDown, select, usePressure = () => true, holdErase = () => true, relay = NO_RELAY }) {
  let active = null;
  let rect = null;

  /* 화면 위치 → 칠판 기준 비율 좌표(확대 상태를 거꾸로 풀어 줍니다) */
  function toPt(ev) {
    const { z, x: vx, y: vy } = board.view;
    const fx = (ev.clientX - rect.left) / rect.width;
    const fy = (ev.clientY - rect.top) / rect.height;
    const x = Math.min(1, Math.max(0, vx + fx / z));
    const y = Math.min(1, Math.max(0, vy + fy / z));
    // 필압 반영을 끄면 펜도 늘 0.5로 기록해, 누르는 힘과 상관없이 같은 굵기가 됩니다
    let p = 0.5;
    if (ev.pointerType === 'pen' && usePressure() && active) {
      const raw = Math.max(PRESSURE_MIN, ev.pressure > 0 ? ev.pressure : 0.2);
      p = active.p == null ? raw : active.p + (raw - active.p) * PRESSURE_SMOOTH;
      if (ev.pressure > 0) active.p = p;   // 버리는 필압 0 점은 평균에 넣지 않습니다
    }
    return [r5(x), r5(y), Math.round(p * 1000) / 1000];
  }

  /* 바뀐 구역(화면 좌표)을 넓힙니다. */
  function growBox(a, p0, p1, lw) {
    const pad = lw / 2 + 3;
    const x0 = Math.min(p0[0], p1[0]) - pad, y0 = Math.min(p0[1], p1[1]) - pad;
    const x1 = Math.max(p0[0], p1[0]) + pad, y1 = Math.max(p0[1], p1[1]) + pad;
    if (!a.box) { a.box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; return; }
    const bx = Math.min(a.box.x, x0), by = Math.min(a.box.y, y0);
    a.box = { x: bx, y: by, w: Math.max(a.box.x + a.box.w, x1) - bx, h: Math.max(a.box.y + a.box.h, y1) - by };
  }

  /* 새 점까지 짧은 조각 하나를 그립니다(화면 좌표, 확대하면 굵기도 함께 커집니다). */
  function drawTo(q) {
    const a = active;
    const W = board.w;
    const z = board.view.z;
    const prev = a.pts.length ? a.pts[a.pts.length - 1] : q;
    const s0 = board.toScreen(prev[0], prev[1]);
    const s1 = board.toScreen(q[0], q[1]);
    const ctx = board.liveCtx;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    let lw;
    const lasso = a.mode === 'erase' || a.mode === 'pick';
    if (lasso) {
      lw = 2.5;
      ctx.strokeStyle = LASSO_COLOR[a.mode];
      ctx.lineWidth = lw;
      ctx.setLineDash([8, 7]);
      ctx.lineDashOffset = -a.len;   // 조각이 이어져도 점선 간격이 끊기지 않게 합니다
    } else {
      lw = previewWidth(a.st, (prev[2] + q[2]) / 2, W) * z;
      ctx.strokeStyle = a.color;
      ctx.lineWidth = lw;
      ctx.setLineDash([]);
    }
    ctx.beginPath();
    ctx.moveTo(s0[0], s0[1]);
    ctx.lineTo(s1[0], s1[1]);
    ctx.stroke();
    if (lasso) {
      ctx.setLineDash([]);
      a.len += Math.hypot(s1[0] - s0[0], s1[1] - s0[1]);
    }
    growBox(a, s0, s1, lw);
    a.pts.push(q);
  }

  /* 누른 자리에서 멀리 움직이면 이 획에서는 꾹 누르기를 더 보지 않습니다. */
  function checkHold(ev) {
    const h = active.hold;
    if (h && Math.hypot(ev.clientX - h.x, ev.clientY - h.y) > HOLD_MOVE) stopHold(active);
  }
  function stopHold(a) {
    if (!a || !a.hold) return;
    clearTimeout(a.hold.timer);
    a.hold = null;
  }

  /* 꾹 누른 채 HOLD_MS가 지나면: 찍힌 점을 지우고, 이 획을 그 자리에서 시작하는 고리 지우개로 바꿉니다. */
  function holdToErase() {
    const a = active;
    if (!a || !a.hold) return;
    const q = a.pts.length ? a.pts[a.pts.length - 1] : a.hold.q;
    a.hold = null;
    board.restoreRegion(a.box);
    relay.end();   // 교실 PC로 보내던 점도 지웁니다
    Object.assign(a, { mode: 'erase', temp: true, pts: [], zeros: [], box: null, len: 0 });
    // 지우개로 바뀐 것을 알리는 빨간 원(펜을 떼면 고리 자국과 함께 지워집니다)
    const s = board.toScreen(q[0], q[1]);
    const ctx = board.liveCtx;
    ctx.setLineDash([]);
    ctx.strokeStyle = LASSO_COLOR.erase;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(s[0], s[1], HOLD_RING, 0, Math.PI * 2);
    ctx.stroke();
    growBox(a, s, s, HOLD_RING * 2);
    drawTo(q);
    try { navigator.vibrate?.(30); } catch (_) { /* 진동이 없는 기기 */ }
  }

  function addPoint(ev) {
    if (active.hold) checkHold(ev);
    if (ev.pointerType === 'pen' && ev.pressure === 0) { active.zeros.push(toPt(ev)); return; }
    const q = toPt(ev);
    if (active.mode === 'laser') { laser.add(q); active.pts.push(q); relay.point(q); return; }
    if (active.mode === 'move') { active.last = q; return; }
    drawTo(q);
    if (active.mode === 'draw') relay.point(q);   // 교실 PC로 실시간 전달(공유 중일 때)
  }

  function cancel() {
    if (!active) return;
    stopHold(active);
    if (active.mode === 'laser') laser.end();
    else if (active.mode === 'move') select.end(true);
    else board.restoreRegion(active.box);
    relay.end();
    active = null;
  }

  host.addEventListener('pointerdown', (e) => {
    // 마우스는 왼쪽 버튼과, S펜 버튼이 오른쪽 버튼으로 들어올 때를 생각해 오른쪽 버튼으로도 씁니다
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
    onDown();
    if (e.pointerType === 'touch') return;   // 손가락·손바닥으로는 그리지 않습니다
    begin(e);
  });

  /* 펜을 대는 신호 없이 누른 채 움직이는 신호만 올 때(S펜 버튼을 누른 채 쓸 때 등) 선을 시작해도 되는지.
     펜은 닿아 있으면(buttons가 0이 아님), 마우스는 오른쪽 버튼을 누르고 있을 때만입니다. */
  const pressedMove = (e) =>
    (e.pointerType === 'pen' && e.buttons !== 0) || (e.pointerType === 'mouse' && (e.buttons & 2) !== 0);

  function begin(e) {
    if (active) return;
    rect = host.getBoundingClientRect();
    const temp = isEraserTip(e);   // 이 획만 고리 지우개
    const mode = temp ? 'erase' : getMode();
    const st = getStyle(e.pointerType);
    active = {
      pid: e.pointerId, type: e.pointerType, mode, st, temp,
      color: previewColor(st, baseColor(board.background)),
      pts: [], zeros: [], box: null, len: 0, p: null, hold: null,
    };
    if (mode === 'laser') {
      const q = toPt(e);
      active.pts.push(q);
      laser.begin(q);
      relay.begin('laser');
      relay.point(q);
    } else if (mode === 'select') {
      const q = toPt(e);
      if (select.down(q) === 'move') {
        active.mode = 'move';
        active.start = q;
        active.last = q;
      } else {
        active.mode = 'pick';
        drawTo(q);
      }
    } else {
      if (mode === 'draw') {
        relay.begin('draw', st);
        // 꾹 눌러 지우기: 누른 자리와 시각을 기억해 두고, 움직이지 않은 채 HOLD_MS가 지나면 지우개로 바꿉니다
        if (holdErase()) active.hold = { x: e.clientX, y: e.clientY, q: toPt(e), timer: setTimeout(holdToErase, HOLD_MS) };
      }
      addPoint(e);
    }
    try { host.setPointerCapture(e.pointerId); } catch (_) { /* 가짜 입력으로 시험할 때 */ }
    e.preventDefault();
  }

  host.addEventListener('pointermove', (e) => {
    if (!active && pressedMove(e)) { onDown(); begin(e); return; }
    if (!active || e.pointerId !== active.pid) return;
    let list = [];
    if (typeof e.getCoalescedEvents === 'function') {
      try { list = e.getCoalescedEvents(); } catch (_) { list = []; }
    }
    if (active.mode === 'move') {
      // 옮길 때는 마지막 위치만 쓰면 됩니다
      addPoint(e);
      select.move(active.last[0] - active.start[0], active.last[1] - active.start[1]);
    } else {
      for (const ev of (list.length ? list : [e])) addPoint(ev);
    }
  });

  function finish(e, cancelled) {
    if (!active || e.pointerId !== active.pid) return;
    // 펜·마우스 선이 취소되면 그때까지 그은 선을 남깁니다(지우개·선택·레이저는 취소합니다)
    if (cancelled && !(active.mode === 'draw' && active.pts.length)) { cancel(); return; }
    const a = active;
    active = null;
    stopHold(a);
    if (a.mode === 'laser') { laser.end(); relay.end(); return; }
    if (a.mode === 'erase') { onErase(a.pts, a.box, a.temp); return; }
    if (a.mode === 'move') { select.end(false); return; }
    if (a.mode === 'pick') { select.pick(a.pts, a.box); return; }
    // 필압을 0으로만 보내는 펜이면 버린 점을 되살려 선이 사라지지 않게 합니다
    if (a.type === 'pen' && a.pts.length <= 2 && a.zeros.length > 3) a.pts = a.pts.concat(a.zeros.map((q) => [q[0], q[1], 0.5]));
    if (!a.pts.length) { board.restoreRegion(a.box); relay.end(); return; }
    // 한 번 톡 찍은 점도 보이도록 아주 짧은 선으로 만듭니다
    const pts = a.pts.length === 1 ? [a.pts[0], [a.pts[0][0] + 0.0004, a.pts[0][1] + 0.0004, a.pts[0][2]]] : a.pts;
    onCommit({ ...a.st, pts }, a.box);
    relay.end();   // 완성된 선을 올린 뒤에 실시간 선을 지웁니다
  }
  host.addEventListener('pointerup', (e) => finish(e, false));
  host.addEventListener('pointercancel', (e) => finish(e, true));

  return {
    get drawing() { return !!active; },
  };
}
