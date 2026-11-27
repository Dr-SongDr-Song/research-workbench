/*
 * 奶蛙桌宠 · 参数化骨架模型（不是 PNG 切换）
 *
 * 依据 assets/pet/milkfrog/sprites 里的参考图，把角色拆成可关节化的部件：
 *   身体 / 奶油肚皮 / 眼睛(可眨、可转) / 嘴(微笑or张开) / 双臂 / 双腿
 * 每个姿势是一组关节参数，切换时在参数上做缓动插值，
 * 再叠加一层持续的程序动画（呼吸、眨眼、轻微摇摆），所以动作是连续形变而不是硬切图。
 *
 * 对外 API：
 *   window.MilkFrogModel.mount(canvas)  挂载并返回实例
 *   instance.pose(name, ms)             缓动到某个姿势
 *   instance.react()                    点击反馈（随机挑一个表情姿势）
 *   instance.ambient()                  低频环境动作
 *   instance.setNight(bool)             夜间切换睡姿
 */
(function () {
  'use strict';

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const ease = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

  // 默认（站立待机）姿势参数
  const BASE = {
    bx: 0, by: 0,          // 整体位移
    rot: 0,                // 身体倾斜（度）
    sx: 1, sy: 1,          // 挤压/拉伸
    al: -14, ar: 14,       // 左/右臂旋转角（度，画布顺时针为正）
    leg: 0,                // 腿分开幅度
    eye: 1,                // 眼睛开合 1=睁 0=闭
    look: 0, lookY: 0,     // 瞳孔偏移 -1..1
    mouth: 0               // 嘴张开程度 0=微笑 1=大张
  };

  // 从参考图提炼出的姿势库（名字对应素材池语义）
  const POSES = {
    idle:     { by: 0,  rot: 0,  sx: 1,    sy: 1,    al: -14, ar: 14,   eye: 1,   look: 0,    mouth: 0 },
    sit:      { by: 8,  rot: 0,  sx: 1.08, sy: 0.9,  al: -130, ar: 130, eye: 1,   look: -0.45, mouth: 0 },
    laugh:    { by: -3, rot: -8, sx: 1.02, sy: 0.96, al: -59,  ar: 59,  eye: 0.15, look: 0,   mouth: 1 },
    wave:     { by: 0,  rot: 4,  sx: 1,    sy: 1,    al: -14, ar: -116, eye: 1,   look: 0.25, mouth: 0.3 },
    drink:    { by: 0,  rot: 0,  sx: 1,    sy: 1,    al: -100, ar: -12, eye: 1,   look: 0,    mouth: 0.28 },
    sleep:    { by: 10, rot: 6,  sx: 1.1,  sy: 0.82, al: 18,   ar: -18,  eye: 0,   look: 0,    mouth: 0 },
    cheer:    { by: -12, rot: 0, sx: 0.94, sy: 1.1,  al: 130,  ar: -130, eye: 0.3, look: 0,   mouth: 1 },
    think:    { by: 2,  rot: -4, sx: 1,    sy: 0.98, al: -130, ar: -10, eye: 1,   look: -0.5, mouth: 0 },
    surprise: { by: -2, rot: 0,  sx: 0.96, sy: 1.04, al: 70,   ar: -70,  eye: 1.3, look: 0,   mouth: 0.6 },
    eat:      { by: 0,  rot: 2,  sx: 1,    sy: 1,    al: 42,   ar: 42,   eye: 0.8, look: 0.1, mouth: 0.45 },
    work:     { by: 2,  rot: 0,  sx: 1,    sy: 0.98, al: 34,   ar: -34,  eye: 1,   look: 0,    mouth: 0 },
    walk:     { by: -2, rot: 0,  sx: 1,    sy: 1,    al: 30,   ar: -30,  eye: 1,   look: 0,    mouth: 0.2 }
  };

  function makeModel(canvas) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // 逻辑坐标系固定 120x120，高分屏用 3 倍内部分辨率保证清晰
    const SIZE = 120;
    const SCALE = 3;
    canvas.width = SIZE * SCALE;
    canvas.height = SIZE * SCALE;
    ctx.scale(SCALE, SCALE);

    let current = Object.assign({}, BASE);
    let from = Object.assign({}, BASE);
    let to = Object.assign({}, BASE);
    let tweenStart = 0;
    let tweenDur = 620;
    let night = false;
    let running = false;
    let raf = 0;
    let blinkStart = -1000;
    let nextBlink = rand(1800, 4200);
    let last = 0;

    const keys = Object.keys(BASE);

    function pose(name, ms) {
      const target = POSES[name];
      if (!target) return;
      from = Object.assign({}, current);
      to = Object.assign({}, BASE, target);
      tweenStart = performance.now();
      tweenDur = ms == null ? 620 : ms;
    }

    function react() {
      pose(pick(['laugh', 'wave', 'cheer', 'surprise', 'sit', 'think']), 420);
    }

    function ambient() {
      const scenes = night
        ? ['sleep', 'sleep', 'think']
        : ['eat', 'drink', 'work', 'walk', 'sit', 'laugh', 'wave', 'cheer'];
      pose(pick(scenes), 900);
    }

    function setNight(value) {
      night = !!value;
      pose(night ? 'sleep' : 'idle', 1200);
    }

    // ---- 绘制部件 ----
    function drawLegs(s) {
      [-1, 1].forEach((side) => {
        ctx.save();
        ctx.translate(60 + side * 15, 90);
        ctx.rotate(side * (5 + s.leg));
        ctx.strokeStyle = '#E3A832';
        ctx.lineWidth = 12;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, 12);
        ctx.stroke();
        ctx.fillStyle = '#776C57';
        ctx.beginPath();
        ctx.ellipse(side * 2, 14, 7, 5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });
    }

    function drawBody() {
      const g = ctx.createRadialGradient(46, 32, 3, 60, 62, 54);
      g.addColorStop(0, '#FFF1BC');
      g.addColorStop(0.35, '#FFDE76');
      g.addColorStop(0.72, '#F6C345');
      g.addColorStop(1, '#D89426');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(60, 14);
      ctx.bezierCurveTo(83, 14, 95, 37, 95, 62);
      ctx.bezierCurveTo(95, 88, 81, 103, 60, 103);
      ctx.bezierCurveTo(39, 103, 25, 88, 25, 62);
      ctx.bezierCurveTo(25, 37, 37, 14, 60, 14);
      ctx.closePath();
      ctx.fill();
    }

    function drawBelly() {
      const g = ctx.createRadialGradient(56, 66, 2, 60, 76, 26);
      g.addColorStop(0, '#FFFDF3');
      g.addColorStop(0.6, '#FFF2D6');
      g.addColorStop(1, '#EBDCB6');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(60, 76, 25, 22, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    function drawArm(s, side) {
      const shoulderX = side < 0 ? 30 : 90;
      const angle = (side < 0 ? s.al : s.ar) * Math.PI / 180;
      ctx.save();
      ctx.translate(shoulderX, 58);
      ctx.rotate(angle);
      const g = ctx.createLinearGradient(-6, 0, 6, 0);
      g.addColorStop(0, '#F9C94C');
      g.addColorStop(1, '#DA9527');
      ctx.strokeStyle = g;
      ctx.lineWidth = 11;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, 1);
      ctx.lineTo(0, 21);
      ctx.stroke();
      // 深色的手
      ctx.fillStyle = '#776C57';
      ctx.beginPath();
      ctx.ellipse(0, 23, 6.2, 5.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(40,34,24,.35)';
      ctx.lineWidth = 0.9;
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.moveTo(i * 2.2, 21);
        ctx.lineTo(i * 2.4, 26);
        ctx.stroke();
      }
      ctx.restore();
    }

    function drawFace(s) {
      const open = clamp(s.eye * s.blink, 0, 1.3);
      const lx = s.look * 1.8;
      const ly = s.lookY * 1.4;
      [47, 73].forEach((ex) => {
        ctx.fillStyle = '#7E8254';
        ctx.beginPath();
        ctx.ellipse(ex, 42, 8, 9, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#171A17';
        const eh = Math.max(0.5, 7 * open);
        ctx.beginPath();
        ctx.ellipse(ex + lx, 42 + ly, 6, eh, 0, 0, Math.PI * 2);
        ctx.fill();
        if (open > 0.42) {
          ctx.fillStyle = 'rgba(255,255,255,.92)';
          ctx.beginPath();
          ctx.arc(ex + lx - 2, 42 + ly - 2.6, 1.7, 0, Math.PI * 2);
          ctx.fill();
        }
      });
      const my = 56;
      if (s.mouth < 0.06) {
        ctx.strokeStyle = '#5A3C22';
        ctx.lineWidth = 1.9;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(55, my);
        ctx.quadraticCurveTo(60, my + 3.4, 65, my);
        ctx.stroke();
      } else {
        const mh = 2.5 + s.mouth * 8;
        ctx.fillStyle = '#3E2418';
        ctx.beginPath();
        ctx.ellipse(60, my + 2, 4.5 + s.mouth * 3.5, mh, 0, 0, Math.PI * 2);
        ctx.fill();
        if (s.mouth > 0.5) {
          ctx.fillStyle = '#C97A7A';
          ctx.beginPath();
          ctx.ellipse(60, my + 2 + mh * 0.45, 3.4, 2, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    function render(now) {
      if (!running) return;
      const dt = Math.min(64, now - (last || now));
      last = now;

      // 姿势缓动
      const t = ease(clamp((now - tweenStart) / tweenDur, 0, 1));
      keys.forEach((k) => { current[k] = lerp(from[k], to[k], t); });

      // 眨眼：随机间隔，160ms 内闭→开
      if (now > nextBlink) { blinkStart = now; nextBlink = now + rand(2200, 6000); }
      const bp = clamp((now - blinkStart) / 160, 0, 1);
      const blink = now - blinkStart <= 160 ? Math.abs(bp * 2 - 1) : 1;

      // 持续程序动画：呼吸 + 轻微摇摆 + 上下浮动
      const breath = Math.sin(now / 1350);
      const sway = Math.sin(now / 3400);
      const bob = Math.sin(now / 900);
      const s = Object.assign({}, current, {
        blink,
        sy: current.sy + breath * 0.018,
        sx: current.sx - breath * 0.01,
        rot: current.rot + sway * 1.1,
        by: current.by + bob * 0.5
      });

      ctx.clearRect(0, 0, SIZE, SIZE);
      ctx.save();
      ctx.translate(60 + s.bx, 60 + s.by);
      ctx.rotate(s.rot * Math.PI / 180);
      ctx.scale(s.sx, s.sy);
      ctx.translate(-60, -60);
      drawLegs(s);
      drawBody();
      drawBelly();
      drawArm(s, -1);
      drawArm(s, 1);
      drawFace(s);
      ctx.restore();

      raf = requestAnimationFrame(render);
    }

    return {
      pose,
      react,
      ambient,
      setNight,
      start() {
        if (running) return;
        running = true;
        last = 0;
        pose('idle', 0);
        raf = requestAnimationFrame(render);
      },
      stop() { running = false; cancelAnimationFrame(raf); }
    };
  }

  window.MilkFrogModel = {
    mount(canvas) { return canvas ? makeModel(canvas) : null; }
  };
})();
