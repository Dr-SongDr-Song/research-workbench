/*
 * 奶蛙桌宠 V3：骨架模型驱动
 * - 用 MilkFrogModel 在 Canvas 上实时绘制，姿势之间平滑形变
 * - 待机时随机摆姿势（夜间睡姿）；点击给表情反馈；低频环境动作
 * - Canvas 不可用时回落到静态图，再不行回落原 CSS 青蛙
 */
(() => {
  'use strict';

  const BASE = 'assets/pet/milkfrog/';
  const POSES = window.MILK_POSES || {};
  const pool = (name) => (Array.isArray(POSES[name]) && POSES[name].length ? POSES[name] : []);

  const ball = document.getElementById('petBall');
  const canvas = document.getElementById('petMilkModel');
  const img = document.getElementById('petMilk');
  if (!ball) return;

  const between = (min, max) => min + Math.random() * (max - min);
  const isNight = () => { const h = new Date().getHours(); return h >= 22 || h < 7; };

  const hideLegacy = () => {
    ball.classList.add('milk-on');
    const inner = ball.querySelector('.pet-ball-inner');
    if (inner) inner.style.display = 'none';
    ball.querySelectorAll('.frog-frame').forEach((el) => { el.style.display = 'none'; });
  };

  // ---- 首选：Canvas 骨架模型 ----
  const model = window.MilkFrogModel && window.MilkFrogModel.mount
    ? window.MilkFrogModel.mount(canvas)
    : null;

  if (model) {
    hideLegacy();
    canvas.style.opacity = '1';
    if (img) img.style.opacity = '0';
    model.setNight(isNight());
    model.start();

    let idleTimer = null;
    const scheduleIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        // 只在不处于点击反馈时切姿势，避免打断
        model.pose(isNight() ? 'sleep' : pickIdle(), 900);
        scheduleIdle();
      }, between(4200, 8500));
    };
    const idleNames = ['idle', 'sit', 'think', 'work', 'walk', 'idle'];
    const pickIdle = () => idleNames[Math.floor(Math.random() * idleNames.length)];
    scheduleIdle();

    ball.addEventListener('pointerdown', () => {
      model.react();
      scheduleIdle();
    }, true);

    // 低频环境动作：吃饭 / 喝水 / 庆祝 / 玩耍
    const ambient = () => {
      setTimeout(() => {
        model.ambient();
        ambient();
      }, between(45000, 90000));
    };
    ambient();

    // 每分钟校准一次昼夜，跨过 22:00 / 07:00 自动换睡姿
    setInterval(() => model.setNight(isNight()), 60000);
  } else {
    // ---- 兜底：静态图轮换（原 V2 行为） ----
    const pick = (list) => list[Math.floor(Math.random() * list.length)];
    const idlePool = () => {
      const night = isNight();
      return night && pool('rest').length ? pool('rest') : pool('idle');
    };
    let timer = null;
    let acting = false;
    const show = (file) => {
      if (!file || !img) return;
      const next = BASE + file;
      if (img.getAttribute('src') !== next) img.src = next;
    };
    if (img) {
      img.addEventListener('load', () => { hideLegacy(); img.style.opacity = '1'; });
      img.addEventListener('error', () => { img.style.opacity = '0'; });
    }
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (acting) return;
        show(pick(idlePool()));
        schedule();
      }, between(3500, 9000));
    };
    const hold = (file, ms) => {
      acting = true;
      clearTimeout(timer);
      show(file);
      setTimeout(() => {
        acting = false;
        show(pick(idlePool()));
        schedule();
      }, ms);
    };
    ball.addEventListener('pointerdown', () => {
      if (acting) return;
      const reactions = [].concat(pool('happy'), pool('laugh'), pool('celebrate'), pool('surprised'));
      hold(pick(reactions.length ? reactions : pool('idle')), 1600);
    }, true);
    show(pool('idle')[0]);
    schedule();
  }

  // 聊天气泡头像：用一张干净的静态图即可（气泡里尺寸很小，不需要动画）
  const chatAvatar = document.getElementById('petChatAvatar');
  if (chatAvatar && pool('idle').length) {
    chatAvatar.classList.add('milk-avatar');
    chatAvatar.hidden = false;
    chatAvatar.src = BASE + pool('idle')[0];
  }
  const chatFrog = document.getElementById('petChatFrog');
  if (chatFrog) chatFrog.style.display = 'none';
})();
