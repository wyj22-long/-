'use strict';

/* ==========================================================
   课堂随机点名器 · 逻辑脚本
   功能：名单管理、随机抽取、不重复模式、历史记录、本地保存
   ========================================================== */

const STORAGE_KEY = 'rollcall.state.v1';
const MAX_ROSTER = 200;      // 名单人数上限
const MAX_HISTORY = 12;      // 历史记录最多保留条数
const NAME_MAX_LENGTH = 20;  // 单个姓名最大长度

// 示例名单（首次打开或点击“恢复示例名单”时使用）
const DEFAULT_ROSTER = [
  '张伟', '王芳', '李娜', '刘洋', '陈静', '杨帆',
  '赵磊', '黄敏', '周杰', '吴倩', '徐强', '孙悦',
  '胡军', '朱琳', '高远', '林晓', '何雨', '郭涛',
  '马丽', '罗成', '梁爽', '宋佳', '唐宇', '许晴',
];

// 页面元素
const el = {
  stageCard: document.getElementById('stageCard'),
  stage: document.getElementById('stage'),
  stageHint: document.getElementById('stageHint'),
  stageName: document.getElementById('stageName'),
  stageSub: document.getElementById('stageSub'),
  roundLabel: document.getElementById('roundLabel'),
  noRepeatToggle: document.getElementById('noRepeatToggle'),
  progressWrap: document.getElementById('progressWrap'),
  progressBar: document.getElementById('progressBar'),
  progressFill: document.getElementById('progressFill'),
  drawnCount: document.getElementById('drawnCount'),
  totalCount: document.getElementById('totalCount'),
  drawBtn: document.getElementById('drawBtn'),
  drawBtnText: document.getElementById('drawBtnText'),
  resetBtn: document.getElementById('resetBtn'),
  historyWrap: document.getElementById('historyWrap'),
  historyList: document.getElementById('historyList'),
  openDrawerBtn: document.getElementById('openDrawerBtn'),
  rosterCountBadge: document.getElementById('rosterCountBadge'),
  drawerMask: document.getElementById('drawerMask'),
  rosterDrawer: document.getElementById('rosterDrawer'),
  closeDrawerBtn: document.getElementById('closeDrawerBtn'),
  drawerCount: document.getElementById('drawerCount'),
  rosterList: document.getElementById('rosterList'),
  addNameInput: document.getElementById('addNameInput'),
  addNameBtn: document.getElementById('addNameBtn'),
  importTextarea: document.getElementById('importTextarea'),
  importBtn: document.getElementById('importBtn'),
  sampleBtn: document.getElementById('sampleBtn'),
  clearBtn: document.getElementById('clearBtn'),
  doneBtn: document.getElementById('doneBtn'),
  confettiCanvas: document.getElementById('confettiCanvas'),
  toast: document.getElementById('toast'),
};

let state = loadState();
let rolling = false;       // 是否正在播放抽取动画
let rollTimer = null;
let toastTimer = null;
let confettiId = 0;

/* ----------------------------------------------------------
   一、工具函数
   ---------------------------------------------------------- */

/**
 * 生成 [0, max) 范围内的随机整数。
 * 优先使用 crypto.getRandomValues，并通过“拒绝采样”避免取模偏差，
 * 让每个姓名被抽中的概率相同。
 */
function randomIndex(max) {
  if (max <= 1) return 0;
  if (!window.crypto || !window.crypto.getRandomValues) {
    return Math.floor(Math.random() * max);
  }
  const buffer = new Uint32Array(1);
  // 只接受小于 limit 的随机数，保证结果落在完整周期内
  const limit = Math.floor(0x100000000 / max) * max;
  do {
    window.crypto.getRandomValues(buffer);
  } while (buffer[0] >= limit);
  return buffer[0] % max;
}

/** 校验并整理姓名数组：去空格、去空值、去重、限制长度 */
function sanitizeNames(values) {
  if (!Array.isArray(values)) return [];
  const seen = new Set();
  const result = [];
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const name = value.trim().slice(0, NAME_MAX_LENGTH);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    result.push(name);
    if (result.length >= MAX_ROSTER) break;
  }
  return result;
}

/** 把文本框中的内容拆成姓名（支持换行、逗号、顿号、分号、空格） */
function parseNames(text) {
  return sanitizeNames(text.split(/[\s,，、;；]+/u));
}

/** 是否开启“减少动态效果” */
function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 保存状态到 localStorage */
function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    console.warn('保存失败：', error);
  }
}

/** 从 localStorage 读取状态，数据不合法时使用默认值 */
function loadState() {
  const fallback = {
    roster: DEFAULT_ROSTER.slice(),
    roundDrawn: [],
    history: [],
    result: '',
    noRepeat: true,
    round: 1,
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const saved = JSON.parse(raw);
    if (!saved || typeof saved !== 'object') return fallback;

    const roster = Array.isArray(saved.roster)
      ? sanitizeNames(saved.roster)
      : DEFAULT_ROSTER.slice();
    const rosterSet = new Set(roster);

    // 只保留仍在名单中的已抽姓名，避免数据不一致
    const roundDrawn = sanitizeNames(saved.roundDrawn)
      .filter((name) => rosterSet.has(name));
    // 历史记录允许重复（可重复模式下同一人可能被多次抽到），因此不去重
    const history = Array.isArray(saved.history)
      ? saved.history
        .filter((name) => typeof name === 'string')
        .map((name) => name.trim().slice(0, NAME_MAX_LENGTH))
        .filter((name) => name && rosterSet.has(name))
        .slice(0, MAX_HISTORY)
      : [];
    const result = typeof saved.result === 'string' && rosterSet.has(saved.result)
      ? saved.result
      : '';
    const round = Number.isInteger(saved.round) && saved.round > 0 ? saved.round : 1;

    return {
      roster,
      roundDrawn,
      history,
      result,
      noRepeat: saved.noRepeat !== false,
      round,
    };
  } catch (error) {
    console.warn('读取失败，已使用默认名单：', error);
    return fallback;
  }
}

/** 顶部小提示 */
function showToast(message) {
  el.toast.textContent = message;
  el.toast.classList.add('is-show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.toast.classList.remove('is-show');
  }, 2200);
}

/* ----------------------------------------------------------
   二、界面渲染
   ---------------------------------------------------------- */

/** 完整刷新页面 */
function renderAll() {
  el.noRepeatToggle.checked = state.noRepeat;
  el.stageCard.classList.toggle('is-repeat', !state.noRepeat);
  el.roundLabel.textContent = state.noRepeat
    ? `第 ${state.round} 轮`
    : '可重复模式';

  renderStage();
  renderProgress();
  renderHistory();
  renderRoster();
  updateControls();
}

/** 根据姓名长度调整字号，避免长姓名撑破卡片 */
function updateNameSize(name) {
  const length = Array.from(name).length;
  el.stageName.classList.toggle('is-long', length > 8 && length <= 14);
  el.stageName.classList.toggle('is-xlong', length > 14);
}

/** 刷新中央舞台 */
function renderStage() {
  if (rolling) return;

  el.stage.classList.remove('is-win', 'is-empty');
  el.stageName.classList.remove('is-title');
  updateNameSize('');

  if (state.result) {
    // 刷新后恢复上一次的抽取结果
    el.stageHint.textContent = '抽中的同学是';
    el.stageName.textContent = state.result;
    el.stageSub.textContent = state.noRepeat
      ? `本轮第 ${state.roundDrawn.length} 位 · 请准备回答`
      : '可重复模式 · 可再次抽到同名同学';
    updateNameSize(state.result);
    el.drawBtnText.textContent = '再抽一位';
  } else if (state.roster.length === 0) {
    el.stage.classList.add('is-empty');
    el.stageHint.textContent = '先添加同学姓名';
    el.stageName.textContent = '名单还是空的';
    el.stageSub.textContent = '点击右上角「名单管理」添加或导入名单';
    el.drawBtnText.textContent = '添加名单';
  } else {
    el.stageHint.textContent = '点击下方按钮，开始随机点名';
    el.stageName.classList.add('is-title');
    el.stageName.textContent = '准备好了吗？';
    el.stageSub.textContent = `共 ${state.roster.length} 位同学参与本轮`;
    el.drawBtnText.textContent = '开始点名';
  }
}

/** 刷新进度条 */
function renderProgress() {
  const drawn = state.noRepeat ? state.roundDrawn.length : 0;
  const total = state.roster.length;
  const percent = total === 0 ? 0 : Math.round((drawn / total) * 100);

  el.drawnCount.textContent = drawn;
  el.totalCount.textContent = total;
  el.progressFill.style.width = `${percent}%`;
  el.progressBar.setAttribute('aria-valuemax', String(total));
  el.progressBar.setAttribute('aria-valuenow', String(drawn));
}

/** 刷新最近抽到的姓名 */
function renderHistory() {
  if (state.history.length === 0) {
    el.historyWrap.hidden = true;
    el.historyList.replaceChildren();
    return;
  }

  el.historyWrap.hidden = false;
  const chips = state.history.slice(0, 8).map((name) => {
    const chip = document.createElement('span');
    chip.className = 'history-chip';
    chip.textContent = name;
    return chip;
  });
  el.historyList.replaceChildren(...chips);
}

/** 刷新名单面板（使用 createElement 避免拼接 HTML 带来的注入风险） */
function renderRoster() {
  const count = state.roster.length;
  el.rosterCountBadge.textContent = count;
  el.drawerCount.textContent = `${count} 人`;

  if (count === 0) {
    const empty = document.createElement('p');
    empty.className = 'chips__empty';
    empty.textContent = '名单为空，添加或导入同学吧';
    el.rosterList.replaceChildren(empty);
    return;
  }

  const chips = state.roster.map((name) => {
    const chip = document.createElement('span');
    chip.className = 'chip';

    const label = document.createElement('span');
    label.className = 'chip__name';
    label.textContent = name;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'chip__remove';
    removeBtn.textContent = '×';
    removeBtn.setAttribute('aria-label', `移除 ${name}`);
    removeBtn.addEventListener('click', () => removeName(name));

    chip.append(label, removeBtn);
    return chip;
  });
  el.rosterList.replaceChildren(...chips);
}

/** 抽取过程中禁用相关按钮，防止重复操作 */
function updateControls() {
  el.drawBtn.disabled = rolling;
  el.openDrawerBtn.disabled = rolling;
  el.noRepeatToggle.disabled = rolling;
  el.resetBtn.disabled = rolling;
}

/* ----------------------------------------------------------
   三、名单管理
   ---------------------------------------------------------- */

/** 名单被整体替换时重置当前轮次 */
function replaceRoster(names, successMessage) {
  if (rolling) return;

  const nextRoster = sanitizeNames(names);
  const nextSet = new Set(nextRoster);

  state.roster = nextRoster;
  state.roundDrawn = [];
  state.history = state.history.filter((name) => nextSet.has(name));
  state.result = '';
  state.round = 1;

  saveState();
  renderAll();
  showToast(successMessage);
}

/** 添加一位同学 */
function addName() {
  if (rolling) return;

  const name = sanitizeNames([el.addNameInput.value])[0];
  if (!name) {
    showToast('请输入姓名');
    el.addNameInput.focus();
    return;
  }
  if (state.roster.includes(name)) {
    showToast(`名单中已经有「${name}」了`);
    el.addNameInput.select();
    return;
  }
  if (state.roster.length >= MAX_ROSTER) {
    showToast(`名单最多支持 ${MAX_ROSTER} 人`);
    return;
  }

  state.roster.push(name);
  saveState();
  renderAll();
  el.addNameInput.value = '';
  el.addNameInput.focus();
  showToast(`已添加「${name}」`);

  // 让最新添加的姓名滚动到可见区域
  const lastChip = el.rosterList.lastElementChild;
  if (lastChip) lastChip.scrollIntoView({ block: 'nearest' });
}

/** 移除一位同学 */
function removeName(name) {
  if (rolling) return;

  state.roster = state.roster.filter((item) => item !== name);
  state.roundDrawn = state.roundDrawn.filter((item) => item !== name);
  state.history = state.history.filter((item) => item !== name);
  if (state.result === name) state.result = '';

  saveState();
  renderAll();
  showToast(`已移除「${name}」`);
}

/** 批量导入（替换当前名单） */
function importNames() {
  if (rolling) return;

  const text = el.importTextarea.value;
  if (!text.trim()) {
    showToast('请先粘贴或输入名单');
    el.importTextarea.focus();
    return;
  }

  const names = parseNames(text);
  if (names.length === 0) {
    showToast('没有识别到有效的姓名');
    return;
  }

  replaceRoster(names, `已导入 ${names.length} 位同学`);
  el.importTextarea.value = '';
}

/** 清空名单 */
function clearRoster() {
  if (rolling) return;
  if (state.roster.length === 0) {
    showToast('名单已经是空的');
    return;
  }
  if (!window.confirm('确定要清空全部名单吗？此操作无法撤销。')) return;

  state.roster = [];
  state.roundDrawn = [];
  state.history = [];
  state.result = '';
  state.round = 1;
  saveState();
  renderAll();
  showToast('名单已清空');
}

/** 恢复为示例名单 */
function restoreSample() {
  if (rolling) return;
  replaceRoster(DEFAULT_ROSTER, `已恢复示例名单（${DEFAULT_ROSTER.length} 人）`);
}

/* ----------------------------------------------------------
   四、随机抽取
   ---------------------------------------------------------- */

/** 开始抽取 */
function draw() {
  if (rolling) return;

  if (state.roster.length === 0) {
    showToast('名单为空，请先添加同学');
    openDrawer();
    return;
  }

  let candidates;

  if (state.noRepeat) {
    // 本轮已经全部抽过：自动开启新一轮
    if (state.roundDrawn.length >= state.roster.length) {
      state.roundDrawn = [];
      state.round += 1;
      showToast(`本轮已全部抽完，自动进入第 ${state.round} 轮`);
    }
    const drawnSet = new Set(state.roundDrawn);
    candidates = state.roster.filter((name) => !drawnSet.has(name));
  } else {
    candidates = state.roster.slice();
  }

  // 双重保险：确保候选名单不为空
  if (candidates.length === 0) {
    state.roundDrawn = [];
    candidates = state.roster.slice();
  }

  const winner = candidates[randomIndex(candidates.length)];
  const rollPool = candidates.length > 1 ? candidates : state.roster;
  const duration = prefersReducedMotion() ? 80 : 1100;
  const tick = prefersReducedMotion() ? 60 : 70;
  const startedAt = performance.now();

  rolling = true;
  el.stageCard.classList.add('is-rolling');
  el.stage.classList.remove('is-win', 'is-empty');
  el.stageName.classList.remove('is-title');
  el.stageHint.textContent = '正在抽取…';
  el.stageSub.textContent = '随机算法正在从名单中选择';
  el.drawBtnText.textContent = '抽取中…';
  updateControls();
  el.drawBtn.disabled = true;

  let lastShown = '';
  window.clearInterval(rollTimer);
  rollTimer = window.setInterval(() => {
    // 滚动时避免连续两次显示同一个姓名，画面更自然
    let name = rollPool[randomIndex(rollPool.length)];
    if (rollPool.length > 1 && name === lastShown) {
      const nextIndex = (rollPool.indexOf(name) + 1) % rollPool.length;
      name = rollPool[nextIndex];
    }
    lastShown = name;
    el.stageName.textContent = name;
    updateNameSize(name);

    if (performance.now() - startedAt >= duration) {
      finishDraw(winner);
    }
  }, tick);

  // 立即显示第一个候选姓名，避免短暂空白
  const first = rollPool[randomIndex(rollPool.length)];
  el.stageName.textContent = first;
  updateNameSize(first);
}

/** 抽取动画结束，保存结果并更新界面 */
function finishDraw(winner) {
  window.clearInterval(rollTimer);
  rollTimer = null;
  rolling = false;
  el.stageCard.classList.remove('is-rolling');

  if (state.noRepeat) {
    state.roundDrawn.push(winner);
  }
  state.history = [winner, ...state.history].slice(0, MAX_HISTORY);
  state.result = winner;
  saveState();

  renderAll();

  // 重新添加类名，触发“放大弹跳”动画
  el.stage.classList.add('is-win');
  launchConfetti();
}

/** 重置当前轮次 */
function resetRound() {
  if (rolling || !state.noRepeat) return;

  if (state.roundDrawn.length === 0 && !state.result) {
    showToast('当前已经是新一轮，直接开始点名吧');
    return;
  }

  state.roundDrawn = [];
  state.result = '';
  state.round += 1;
  saveState();
  renderAll();
  showToast(`已重置，第 ${state.round} 轮开始`);
}

/** 切换“不重复抽取”模式 */
function toggleRepeatMode() {
  if (rolling) return;

  state.noRepeat = el.noRepeatToggle.checked;
  state.roundDrawn = [];
  state.result = '';
  state.round = 1;
  saveState();
  renderAll();
  showToast(state.noRepeat
    ? '已开启不重复抽取，第 1 轮开始'
    : '已切换为可重复抽取');
}

/* ----------------------------------------------------------
   五、抽取成功的小彩带（Canvas 实现，不依赖第三方库）
   ---------------------------------------------------------- */

function launchConfetti() {
  if (prefersReducedMotion()) return;

  const canvas = el.confettiCanvas;
  const context = canvas.getContext('2d');
  if (!context) return;

  const id = ++confettiId;
  const colors = ['#2563eb', '#60a5fa', '#f59e0b', '#34d399', '#f472b6', '#a78bfa'];
  const width = window.innerWidth;
  const height = window.innerHeight;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);

  canvas.width = width * ratio;
  canvas.height = height * ratio;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);

  const particles = Array.from({ length: 90 }, () => ({
    x: width / 2 + (Math.random() - 0.5) * 120,
    y: height * 0.34,
    vx: (Math.random() - 0.5) * 12,
    vy: -Math.random() * 13 - 5,
    size: 5 + Math.random() * 6,
    rotation: Math.random() * Math.PI,
    spin: (Math.random() - 0.5) * 0.3,
    color: colors[Math.floor(Math.random() * colors.length)],
  }));

  const startedAt = performance.now();

  function frame(now) {
    if (id !== confettiId) return;

    const elapsed = now - startedAt;
    context.clearRect(0, 0, width, height);

    for (const particle of particles) {
      particle.vy += 0.28;
      particle.x += particle.vx;
      particle.y += particle.vy;
      particle.vx *= 0.995;
      particle.rotation += particle.spin;

      context.save();
      context.globalAlpha = Math.max(0, 1 - elapsed / 1700);
      context.translate(particle.x, particle.y);
      context.rotate(particle.rotation);
      context.fillStyle = particle.color;
      context.fillRect(-particle.size / 2, -particle.size / 4, particle.size, particle.size / 2);
      context.restore();
    }

    if (elapsed < 1700) {
      window.requestAnimationFrame(frame);
    } else {
      context.clearRect(0, 0, width, height);
    }
  }

  window.requestAnimationFrame(frame);
}

/* ----------------------------------------------------------
   六、抽屉与事件绑定
   ---------------------------------------------------------- */

function openDrawer() {
  if (rolling) return;
  el.drawerMask.hidden = false;
  el.rosterDrawer.classList.add('is-open');
  el.rosterDrawer.setAttribute('aria-hidden', 'false');
  document.body.classList.add('is-locked');
  renderRoster();
  window.requestAnimationFrame(() => {
    el.closeDrawerBtn.focus({ preventScroll: true });
  });
}

function closeDrawer() {
  el.rosterDrawer.classList.remove('is-open');
  el.rosterDrawer.setAttribute('aria-hidden', 'true');
  el.drawerMask.hidden = true;
  document.body.classList.remove('is-locked');
  el.openDrawerBtn.focus({ preventScroll: true });
}

/** 正在输入文字时，不响应空格抽取快捷键 */
function isTypingTarget(target) {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('input, textarea, select, button, a, [contenteditable="true"]'));
}

el.drawBtn.addEventListener('click', draw);
el.resetBtn.addEventListener('click', resetRound);
el.noRepeatToggle.addEventListener('change', toggleRepeatMode);

el.openDrawerBtn.addEventListener('click', openDrawer);
el.closeDrawerBtn.addEventListener('click', closeDrawer);
el.doneBtn.addEventListener('click', closeDrawer);
el.drawerMask.addEventListener('click', closeDrawer);

el.addNameBtn.addEventListener('click', addName);
el.addNameInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    addName();
  }
});

el.importBtn.addEventListener('click', importNames);
el.sampleBtn.addEventListener('click', restoreSample);
el.clearBtn.addEventListener('click', clearRoster);

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && el.rosterDrawer.classList.contains('is-open')) {
    closeDrawer();
    return;
  }
  if (event.code === 'Space' && !el.rosterDrawer.classList.contains('is-open')
    && !isTypingTarget(event.target)) {
    event.preventDefault();
    draw();
  }
});

// 启动：根据本地数据渲染页面
renderAll();
