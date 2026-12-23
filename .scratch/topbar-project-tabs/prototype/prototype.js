/* 可丢弃原型：宽窄栏项目标签条。状态只在内存里，刷新即回到 URL 指定的初始画面。 */
(() => {
  'use strict';

  const VARIANT_ORDER = ['A', 'B', 'C'];
  const VARIANTS = {
    A: {
      name: '纸质页签',
      spec: '宽 180 / 窄 132px 标签上限（溢出时再封顶至视口） · 3px 间距 · 右钮 40×36 / 6px · 箭头 28×30 · 无渐隐 · 虚线占位页签 + 浮起签',
    },
    B: {
      name: '硬边印章',
      spec: '宽 164 / 窄 124px 标签上限（溢出时再封顶至视口） · 6px 间距 · 右钮 36×34 / 5px · 箭头 28×28 · 无渐隐 · 实心绿当前 + 硬投影浮起',
    },
    C: {
      name: '安静目录轨',
      spec: '宽 152 / 窄 112px 标签上限（溢出时再封顶至视口） · 轨道内分隔 · 右钮 32×34 / 4px · 箭头 26×32 · 两端渐隐 · 竖线落点',
    },
  };

  // 所有路径只存在于这份草稿原型里；没有文件系统访问，也不写入任何状态。
  const PROJECT_SEEDS = [
    { id: 'p01', root: String.raw`E:\ai\MattSkillsPanel` },
    { id: 'p02', root: String.raw`E:\ai\matt-skills` },
    { id: 'p03', root: String.raw`E:\ai\DeepSeek-Harness` },
    { id: 'p04', root: String.raw`E:\work\panel` },
    { id: 'p05', root: String.raw`D:\archive\panel` },
    { id: 'p06', root: String.raw`E:\work\panel-tools` },
    { id: 'p07', root: String.raw`E:\projects\设计系统与组件库国际化和无障碍改版项目` },
    { id: 'p08', root: String.raw`D:\projects\website` },
    { id: 'p09', root: String.raw`E:\ai\content-engine` },
    { id: 'p10', root: String.raw`E:\projects\docs` },
    { id: 'p11', root: String.raw`E:\work\same-parent\shared` },
    { id: 'p12', root: String.raw`D:\work\same-parent\shared` },
    { id: 'p13', root: String.raw`E:\clients\acme\portal` },
    { id: 'p14', root: String.raw`D:\archive\acme-old\portal` },
    { id: 'p15', root: String.raw`E:\ai\mcp-server` },
    { id: 'p16', root: String.raw`E:\work\legacy-app` },
    { id: 'p17', root: String.raw`D:\temp\sandbox` },
    { id: 'p18', root: String.raw`E:\ai\skill-catalog` },
    { id: 'p19', root: String.raw`D:\projects\infra` },
    { id: 'p20', root: String.raw`E:\clients\beta\design-tokens` },
  ];

  function splitRoot(root) {
    return root.split(/[\\/]+/).filter(Boolean);
  }

  const PROJECT_BY_ID = new Map();
  for (const seed of PROJECT_SEEDS) {
    const parts = splitRoot(seed.root);
    PROJECT_BY_ID.set(seed.id, {
      ...seed,
      name: parts.at(-1),
      parents: parts.slice(0, -1),
    });
  }

  const ALL_KEYS = PROJECT_SEEDS.map((p) => p.id);
  const SCENARIOS = {
    empty: { keys: [], current: null },
    one: { keys: ['p01'], current: 'p01' },
    four: { keys: ['p01', 'p07', 'p04', 'p05'], current: 'p01' },
    twenty: { keys: [...ALL_KEYS], current: 'p01' },
  };

  // 同名路径各取“最短的可区分父链条”：先看直接父目录，不够再逐级向上。
  // 例：panel 分别来自 work / archive -> panel · work / panel · archive；
  //     shared 的父目录链 E:\work\same-parent 与 D:\work\same-parent 在第三级才分开。
  function computeContexts(keys) {
    const groups = new Map();
    for (const key of keys) {
      const p = PROJECT_BY_ID.get(key);
      if (!p) continue;
      if (!groups.has(p.name)) groups.set(p.name, []);
      groups.get(p.name).push(p);
    }
    const contexts = {};
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const pending = new Set(group.map((p) => p.id));
      const maxDepth = Math.max(...group.map((p) => p.parents.length));
      for (let depth = 1; depth <= maxDepth && pending.size; depth += 1) {
        const atDepth = new Map(group.map((p) => [p.id, p.parents.slice(-depth).join('\\')]));
        for (const key of [...pending]) {
          const mine = atDepth.get(key);
          if (group.every((other) => other.id === key || atDepth.get(other.id) !== mine)) {
            contexts[key] = mine;
            pending.delete(key);
          }
        }
      }
      for (const key of pending) {
        const p = group.find((item) => item.id === key);
        contexts[key] = p.parents.join('\\');
      }
    }
    return contexts;
  }

  function sameArray(a, b) {
    return a.length === b.length && a.every((value, index) => value === b[index]);
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function createApp(initialScenario, onChange) {
    const root = document.getElementById('prototype-app');
    const track = document.getElementById('project-tabs-track');
    const viewport = document.getElementById('project-tabs-viewport');
    const strip = document.getElementById('project-strip');
    const leftArrow = document.getElementById('strip-left');
    const rightArrow = document.getElementById('strip-right');
    const announcer = document.getElementById('reorder-announcer');
    const notice = document.getElementById('notice');
    const toggle = document.getElementById('directory-actions-toggle');
    const menu = document.getElementById('directory-menu');
    const resetItem = menu.querySelector('[data-menu-action="reset"]');
    const openItem = menu.querySelector('[data-menu-action="open"]');

    const runtime = {
      recent: [],
      current: null,
      order: [],
      contexts: {},
    };

    let drag = null;
    let candidate = null;
    let suppressClickUntil = 0;
    let menuOpen = false;
    let scrollEndRaf = 0;
    let nextNewProjectNumber = 1;

    function isReducedMotion() {
      return root.dataset.motion === 'reduce' || prefersReducedMotion();
    }

    function scrollBehavior() {
      return isReducedMotion() ? 'auto' : 'smooth';
    }

    function announce(text) {
      announcer.textContent = '';
      window.requestAnimationFrame(() => {
        announcer.textContent = text;
      });
    }

    function setNotice(text, isError = false) {
      notice.textContent = text || '';
      notice.classList.toggle('error', Boolean(isError) && Boolean(text));
    }

    function activeSet() {
      const set = new Set(runtime.recent);
      if (runtime.current) set.add(runtime.current);
      return set;
    }

    function normalizeOrder() {
      const active = activeSet();
      const ordered = runtime.order.filter((key) => active.has(key));
      const missing = [];
      // 不在已保存顺序里的候选就是新项目：按最近选择排在前，当前项目兜底。
      if (runtime.current && active.has(runtime.current) && !ordered.includes(runtime.current) && !missing.includes(runtime.current)) {
        missing.push(runtime.current);
      }
      for (const key of runtime.recent) {
        if (active.has(key) && !ordered.includes(key) && !missing.includes(key)) missing.push(key);
      }
      runtime.order = [...missing, ...ordered];
      return runtime.order;
    }

    function displayedKeys() {
      return [...normalizeOrder()];
    }

    // 最近选择顺序只用于初始化缺失的顺序与显式「恢复默认顺序」；
    // 一旦顺序存在，点已有标签只改 recent/current，不改 runtime.order。
    function defaultOrderKeys() {
      const active = activeSet();
      const ordered = runtime.recent.filter((key) => active.has(key));
      if (runtime.current && active.has(runtime.current) && !ordered.includes(runtime.current)) {
        return [runtime.current, ...ordered];
      }
      return ordered;
    }

    function labelOf(key) {
      const p = PROJECT_BY_ID.get(key);
      if (!p) return key;
      return runtime.contexts[key] ? `${p.name} · ${runtime.contexts[key]}` : p.name;
    }

    function refreshLabels() {
      runtime.contexts = computeContexts(displayedKeys());
    }

    function allTabEls() {
      return [...track.querySelectorAll('.project-tab')];
    }

    function tabElByKey(key) {
      return allTabEls().find((el) => el.dataset.key === key) || null;
    }

    function createTabElement(project) {
      const isCurrent = runtime.current === project.id;
      const inHistory = runtime.recent.includes(project.id);
      const tab = document.createElement('div');
      tab.className = `project-tab${isCurrent ? ' is-current' : ''}`;
      tab.dataset.key = project.id;
      tab.setAttribute('role', 'listitem');

      const nameBtn = document.createElement('button');
      nameBtn.type = 'button';
      nameBtn.className = 'project-tab-name';
      nameBtn.dataset.key = project.id;
      nameBtn.title = project.root;
      nameBtn.setAttribute('aria-keyshortcuts', 'Shift+ArrowLeft Shift+ArrowRight');
      if (isCurrent) nameBtn.setAttribute('aria-current', 'true');

      const label = document.createElement('span');
      label.className = 'project-tab-label';
      const nameText = document.createElement('span');
      nameText.className = 'project-tab-name-text';
      nameText.textContent = project.name;
      label.append(nameText);
      if (runtime.contexts[project.id]) {
        const parentHint = document.createElement('span');
        parentHint.className = 'project-tab-parent';
        parentHint.textContent = `· ${runtime.contexts[project.id]}`;
        label.append(parentHint);
      }
      nameBtn.append(label);
      tab.append(nameBtn);

      if (inHistory) {
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'project-tab-remove';
        removeBtn.dataset.key = project.id;
        removeBtn.title = project.root;
        removeBtn.setAttribute('aria-label', `从最近工作区移除「${labelOf(project.id)}」`);
        removeBtn.textContent = '×';
        tab.append(removeBtn);
      }
      return tab;
    }

    function updateMenu() {
      const keys = displayedKeys();
      resetItem.hidden = keys.length === 0 || sameArray(keys, defaultOrderKeys());
      openItem.disabled = !runtime.current;
    }

    function updateOverflow() {
      const max = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
      const overflow = max > 1;
      strip.dataset.overflow = overflow ? 'true' : 'false';
      if (!overflow) {
        leftArrow.disabled = true;
        rightArrow.disabled = true;
        strip.dataset.canLeft = 'false';
        strip.dataset.canRight = 'false';
        return { overflow, max };
      }
      leftArrow.disabled = viewport.scrollLeft <= 0.5;
      rightArrow.disabled = viewport.scrollLeft >= max - 0.5;
      strip.dataset.canLeft = String(viewport.scrollLeft > 0.5);
      strip.dataset.canRight = String(viewport.scrollLeft < max - 0.5);
      return { overflow, max };
    }

    function renderTabs({ preserveScroll = true } = {}) {
      if (drag) abortDrag(false);
      if (candidate) dropCandidate();
      const oldScroll = viewport.scrollLeft;
      refreshLabels();
      const keys = displayedKeys();
      track.replaceChildren();
      if (!keys.length) {
        const empty = document.createElement('span');
        empty.className = 'project-strip-empty';
        empty.textContent = '未选择项目';
        empty.title = '从左侧「初始化/选择目录」菜单选择项目目录';
        track.append(empty);
      } else {
        for (const key of keys) track.append(createTabElement(PROJECT_BY_ID.get(key)));
      }
      viewport.scrollLeft = preserveScroll ? oldScroll : 0;
      updateMenu();
      updateOverflow();
      onChange();
    }

    function ensureVisibleKey(key) {
      const tab = tabElByKey(key);
      if (!tab) return;
      const r = tab.getBoundingClientRect();
      const vr = viewport.getBoundingClientRect();
      let delta = 0;
      if (r.left < vr.left + 2) delta = r.left - vr.left - 2;
      else if (r.right > vr.right - 2) delta = r.right - vr.right + 2;
      if (Math.abs(delta) > 0.5) viewport.scrollBy({ left: delta, behavior: scrollBehavior() });
    }

    function focusTabKey(key) {
      const tab = tabElByKey(key);
      const nameBtn = tab && tab.querySelector('.project-tab-name');
      if (nameBtn) nameBtn.focus({ preventScroll: true });
    }

    function switchCurrent(key) {
      if (!key || key === runtime.current) return;
      if (!PROJECT_BY_ID.has(key)) return;
      runtime.current = key;
      runtime.recent = [key, ...runtime.recent.filter((item) => item !== key)];
      // 切换不改标签顺序：同样的 key 在 runtime.order 里原地高亮。
      renderTabs({ preserveScroll: true });
      ensureVisibleKey(key);
      setNotice(`已切换到「${labelOf(key)}」`);
    }

    function removeHistory(key) {
      if (!runtime.recent.includes(key)) return;
      const wasCurrent = runtime.current === key;
      const label = labelOf(key);
      runtime.recent = runtime.recent.filter((item) => item !== key);
      renderTabs({ preserveScroll: true });
      if (runtime.current) ensureVisibleKey(runtime.current);
      setNotice(wasCurrent
        ? `已从最近工作区移除「${label}」，当前项目仍保留到切换后`
        : `已从最近工作区移除「${label}」`);
    }

    function restoreDefaultOrder() {
      runtime.order = defaultOrderKeys();
      renderTabs({ preserveScroll: true });
      if (runtime.current) ensureVisibleKey(runtime.current);
      setNotice('已恢复默认顺序');
    }

    // 原型只模拟“打开一个此前不在候选集里的新项目”：它入列时才排第 1。
    // 真实实现由选择目录 / 手动输入 / 启动自动发现的新 root 走同一条入列规则。
    function addNewProject() {
      let id;
      let name;
      let root;
      do {
        name = `新项目-${nextNewProjectNumber}`;
        root = `E:\\ai\\new-project-${nextNewProjectNumber}`;
        id = `new${nextNewProjectNumber}`;
        nextNewProjectNumber += 1;
      } while (PROJECT_BY_ID.has(id));
      const parts = splitRoot(root);
      PROJECT_BY_ID.set(id, { id, root, name, parents: parts.slice(0, -1) });
      runtime.recent = [id, ...runtime.recent.filter((key) => key !== id)].slice(0, 20);
      runtime.current = id;
      runtime.order = [id, ...runtime.order.filter((key) => key !== id)];
      renderTabs({ preserveScroll: true });
      ensureVisibleKey(id);
      setNotice(`原型：已模拟打开新项目「${name}」，它排在第 1 位；点已有标签不会改顺序`);
    }

    // ── drag: candidate (haven't crossed threshold) → active drag ──
    function dropCandidate() {
      if (!candidate) return;
      if (candidate.longPressTimer) window.clearTimeout(candidate.longPressTimer);
      releaseCapture(candidate);
      candidate = null;
    }

    function releaseCapture(c) {
      if (!c) return;
      const el = c.sourceButton || c.sourceEl;
      if (el && el.hasPointerCapture && el.hasPointerCapture(c.pointerId)) {
        try { el.releasePointerCapture(c.pointerId); } catch {}
      }
    }

    function pointerInsideStrip(x, y) {
      const r = strip.getBoundingClientRect();
      return x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 8 && y <= r.bottom + 8;
    }

    function activateDrag(start, x, y) {
      if (drag) return;
      if (start.longPressTimer) window.clearTimeout(start.longPressTimer);
      const tab = start.sourceEl;
      const rect = tab.getBoundingClientRect();
      const originalKeys = displayedKeys();
      const originalScroll = viewport.scrollLeft;

      const placeholder = document.createElement('div');
      placeholder.className = 'project-tab-placeholder';
      placeholder.dataset.key = start.key;
      placeholder.style.width = `${Math.max(1, rect.width)}px`;

      // Put the placeholder where the lifted tab was, then hide the source.
      tab.parentNode.insertBefore(placeholder, tab);

      const ghost = tab.cloneNode(true);
      ghost.classList.remove('is-drag-source');
      ghost.classList.add('drag-ghost');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.removeAttribute('role');
      ghost.style.width = `${rect.width}px`;
      ghost.style.height = `${rect.height}px`;
      const appRect = root.getBoundingClientRect();
      ghost.style.left = `${rect.left - appRect.left}px`;
      ghost.style.top = `${rect.top - appRect.top}px`;

      tab.classList.add('is-drag-source');
      root.appendChild(ghost);
      root.classList.add('is-dragging');
      root.classList.remove('is-drag-invalid');

      drag = {
        key: start.key,
        pointerId: start.pointerId,
        pointerType: start.pointerType,
        sourceEl: tab,
        sourceButton: start.sourceButton,
        placeholder,
        ghost,
        startX: start.startX,
        startY: start.startY,
        lastX: x,
        lastY: y,
        originalKeys,
        originalScroll,
        invalid: false,
      };
      if (start.pointerType === 'touch' && typeof navigator.vibrate === 'function') {
        try { navigator.vibrate(8); } catch {}
      }
      updateDragPosition(x, y);
      updateOverflow();
      onChange();
    }

    function updateDragPosition(x, y) {
      if (!drag) return;
      drag.lastX = x;
      drag.lastY = y;
      const dx = x - drag.startX;
      const dy = y - drag.startY;
      drag.ghost.style.setProperty('--dx', `${dx}px`);
      drag.ghost.style.setProperty('--dy', `${dy}px`);
      const inside = pointerInsideStrip(x, y);
      if (inside === drag.invalid) {
        drag.invalid = !inside;
        root.classList.toggle('is-drag-invalid', drag.invalid);
      }
      if (!inside) return;
      placePlaceholderAt(x);
    }

    function placePlaceholderAt(x) {
      if (!drag) return;
      const rest = [...track.querySelectorAll('.project-tab:not(.is-drag-source)')];
      let insertBefore = null;
      for (const el of rest) {
        const r = el.getBoundingClientRect();
        if (x < r.left + r.width / 2) {
          insertBefore = el;
          break;
        }
      }
      if (insertBefore === null) {
        if (drag.placeholder.nextElementSibling !== null) track.appendChild(drag.placeholder);
      } else if (drag.placeholder.nextElementSibling !== insertBefore) {
        track.insertBefore(drag.placeholder, insertBefore);
      }
    }

    function keysFromTrackDom() {
      return [...track.children]
        .filter((el) => !el.classList.contains('is-drag-source'))
        .map((el) => el.dataset.key)
        .filter(Boolean);
    }

    function cleanupDragDom(d) {
      if (!d) return;
      d.ghost.remove();
      d.placeholder.remove();
      d.sourceEl.classList.remove('is-drag-source');
      root.classList.remove('is-dragging', 'is-drag-invalid');
      releaseCapture({ sourceButton: d.sourceButton, sourceEl: d.sourceEl, pointerId: d.pointerId });
    }

    function abortDrag(announceCancel = true) {
      if (!drag) return;
      const d = drag;
      drag = null;
      cleanupDragDom(d);
      suppressClickUntil = performance.now() + 350;
      updateOverflow();
      onChange();
      if (announceCancel) {
        setNotice('已取消顺序调整，顺序未变');
        announce('已取消顺序调整，顺序未变');
      }
    }

    function finishDragAt(x, y) {
      if (!drag) return;
      updateDragPosition(x, y);
      const commit = !drag.invalid && pointerInsideStrip(x, y);
      const d = drag;
      const newKeys = commit ? keysFromTrackDom() : null;
      drag = null;
      cleanupDragDom(d);
      suppressClickUntil = performance.now() + 350;

      if (!commit) {
        updateOverflow();
        onChange();
        setNotice('已取消顺序调整，顺序未变');
        announce('已取消顺序调整，顺序未变');
        return;
      }
      if (!sameArray(newKeys, d.originalKeys)) {
        runtime.order = [...newKeys];
        renderTabs({ preserveScroll: true });
        const index = newKeys.indexOf(d.key) + 1;
        const label = labelOf(d.key);
        announce(`已将「${label}」移到第 ${index} 位，共 ${newKeys.length} 个项目`);
        setNotice(`已将「${label}」移到第 ${index} 位`);
      } else {
        updateOverflow();
        onChange();
      }
    }

    function onTrackPointerDown(event) {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (event.pointerType === 'pen' && event.button !== 0) return;
      if (drag || candidate) return;
      const nameBtn = event.target.closest('.project-tab-name');
      if (!nameBtn || !track.contains(nameBtn)) return;
      const tab = nameBtn.closest('.project-tab');
      if (!tab || tab.classList.contains('is-drag-source')) return;

      candidate = {
        pointerId: event.pointerId,
        pointerType: event.pointerType || 'mouse',
        sourceEl: tab,
        sourceButton: nameBtn,
        key: tab.dataset.key,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        startScroll: viewport.scrollLeft,
        mode: 'pending',
        longPressTimer: null,
      };
      try { nameBtn.setPointerCapture(event.pointerId); } catch {}

      if (candidate.pointerType === 'touch') {
        candidate.longPressTimer = window.setTimeout(() => {
          if (!candidate || candidate.pointerId !== event.pointerId || drag) return;
          const c = candidate;
          candidate = null;
          activateDrag(c, c.lastX, c.lastY);
        }, 450);
      }
    }

    function onWindowPointerMove(event) {
      if (drag) {
        if (event.pointerId !== drag.pointerId) return;
        if (event.cancelable) event.preventDefault();
        updateDragPosition(event.clientX, event.clientY);
        return;
      }
      if (!candidate || event.pointerId !== candidate.pointerId) return;
      candidate.lastX = event.clientX;
      candidate.lastY = event.clientY;
      const dx = event.clientX - candidate.startX;
      const dy = event.clientY - candidate.startY;

      if (candidate.pointerType === 'touch') {
        if (candidate.mode === 'pending' && Math.hypot(dx, dy) > 6) {
          if (candidate.longPressTimer) {
            window.clearTimeout(candidate.longPressTimer);
            candidate.longPressTimer = null;
          }
          candidate.mode = Math.abs(dx) >= Math.abs(dy) ? 'swipe' : 'abort';
        }
        if (candidate.mode === 'swipe') {
          if (event.cancelable) event.preventDefault();
          viewport.scrollLeft = candidate.startScroll - dx;
        }
        return;
      }

      // 鼠标 / 触控笔：超过 6px 才拿起；之前仍可是一次普通单击。
      if (candidate.mode === 'pending' && Math.hypot(dx, dy) > 6) {
        const start = candidate;
        candidate = null;
        activateDrag(start, event.clientX, event.clientY);
      }
    }

    function onWindowPointerUp(event) {
      if (drag) {
        if (event.pointerId !== drag.pointerId) return;
        finishDragAt(event.clientX, event.clientY);
        return;
      }
      if (!candidate || event.pointerId !== candidate.pointerId) return;
      const c = candidate;
      candidate = null;
      if (c.longPressTimer) window.clearTimeout(c.longPressTimer);
      releaseCapture(c);
      if (c.pointerType === 'touch' && (c.mode === 'swipe' || c.mode === 'abort')) {
        suppressClickUntil = performance.now() + 500;
      }
    }

    function onWindowPointerCancel(event) {
      if (drag && event.pointerId === drag.pointerId) {
        abortDrag(true);
        return;
      }
      if (candidate && event.pointerId === candidate.pointerId) {
        const c = candidate;
        candidate = null;
        if (c.longPressTimer) window.clearTimeout(c.longPressTimer);
        releaseCapture(c);
        suppressClickUntil = performance.now() + 500;
      }
    }

    function onTrackClick(event) {
      if (performance.now() < suppressClickUntil || drag) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const removeBtn = event.target.closest('.project-tab-remove');
      if (removeBtn && track.contains(removeBtn)) {
        event.preventDefault();
        event.stopPropagation();
        removeHistory(removeBtn.closest('.project-tab').dataset.key);
        return;
      }
      const nameBtn = event.target.closest('.project-tab-name');
      if (!nameBtn || !track.contains(nameBtn)) return;
      const key = nameBtn.closest('.project-tab').dataset.key;
      switchCurrent(key);
    }

    function moveByKeyboard(key, delta) {
      if (drag) return;
      const keys = displayedKeys();
      const index = keys.indexOf(key);
      if (index < 0) return;
      const nextIndex = index + delta;
      if (nextIndex < 0 || nextIndex >= keys.length) return;
      const next = [...keys];
      const [moved] = next.splice(index, 1);
      next.splice(nextIndex, 0, moved);

      runtime.order = next;
      renderTabs({ preserveScroll: true });
      focusTabKey(key);
      ensureVisibleKey(key);
      const label = labelOf(key);
      const direction = delta < 0 ? '左' : '右';
      announce(`已将「${label}」向${direction}移动一位，现在第 ${nextIndex + 1} 位，共 ${next.length} 个项目`);
      setNotice(`已将「${label}」向${direction}移动一位`);
    }

    function onTrackKeyDown(event) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (!event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
      const nameBtn = event.target.closest && event.target.closest('.project-tab-name');
      if (!nameBtn || !track.contains(nameBtn)) return;
      event.preventDefault();
      moveByKeyboard(nameBtn.closest('.project-tab').dataset.key, event.key === 'ArrowLeft' ? -1 : 1);
    }

    function scrollByOneTab(direction) {
      const max = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
      if (max <= 1) return;
      const tabs = allTabEls();
      if (!tabs.length) return;
      const vr = viewport.getBoundingClientRect();
      const fullyVisible = tabs.filter((tab) => {
        const r = tab.getBoundingClientRect();
        return r.left >= vr.left - 1 && r.right <= vr.right + 1;
      });
      const gap = (() => {
        const raw = getComputedStyle(track).columnGap;
        const parsed = Number.parseFloat(raw);
        return Number.isFinite(parsed) ? parsed : 0;
      })();
      const reference = fullyVisible[0] || tabs[0];
      const step = Math.max(24, reference.getBoundingClientRect().width + gap);
      viewport.scrollBy({ left: direction * step, behavior: scrollBehavior() });
    }

    function onScroll() {
      updateOverflow();
      if (drag) placePlaceholderAt(drag.lastX);
      onChange();
      if (scrollEndRaf) window.cancelAnimationFrame(scrollEndRaf);
      scrollEndRaf = window.requestAnimationFrame(() => {
        scrollEndRaf = 0;
        updateOverflow();
        onChange();
      });
    }

    // ── menu ──
    function setMenu(open) {
      if (menuOpen === open) return;
      menuOpen = open;
      menu.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      updateMenu();
      if (open) {
        window.requestAnimationFrame(() => {
          const first = [...menu.querySelectorAll('[role="menuitem"]')].find((el) => !el.hidden && !el.disabled);
          if (first) first.focus();
        });
      }
    }

    function onMenuClick(event) {
      const item = event.target.closest('[data-menu-action]');
      if (!item || item.disabled) return;
      const action = item.dataset.menuAction;
      setMenu(false);
      toggle.focus();
      if (action === 'reset') {
        restoreDefaultOrder();
      } else if (action === 'manual') {
        addNewProject();
      } else if (action === 'initialize') {
        setNotice('原型：这里会复制初始化提示词，未接入真实剪贴板');
      } else if (action === 'open') {
        if (runtime.current) setNotice(`原型：这里会在资源管理器中打开 ${PROJECT_BY_ID.get(runtime.current).root}`);
      }
    }

    function loadScenario(name) {
      abortDrag(false);
      dropCandidate();
      setMenu(false);
      const scenario = SCENARIOS[name] || SCENARIOS.four;
      runtime.recent = [...scenario.keys];
      runtime.current = scenario.current;
      runtime.order = [...scenario.keys];
      runtime.contexts = {};
      viewport.scrollLeft = 0;
      setNotice('');
      announcer.textContent = '';
      renderTabs({ preserveScroll: false });
    }

    // ── wiring ──
    toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      setMenu(!menuOpen);
    });
    menu.addEventListener('click', onMenuClick);
    document.addEventListener('pointerdown', (event) => {
      if (menuOpen && !event.target.closest('.directory-control')) setMenu(false);
    }, true);

    track.addEventListener('pointerdown', onTrackPointerDown);
    track.addEventListener('click', onTrackClick);
    track.addEventListener('keydown', onTrackKeyDown);
    window.addEventListener('pointermove', onWindowPointerMove, { passive: false });
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
    viewport.addEventListener('scroll', onScroll, { passive: true });
    viewport.addEventListener('wheel', (event) => {
      if (viewport.scrollWidth - viewport.clientWidth <= 1) return;
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        viewport.scrollLeft += event.deltaY;
        event.preventDefault();
      }
    }, { passive: false });
    leftArrow.addEventListener('click', () => scrollByOneTab(-1));
    rightArrow.addEventListener('click', () => scrollByOneTab(1));

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        if (drag) {
          event.preventDefault();
          abortDrag(true);
        } else if (candidate) {
          dropCandidate();
        } else if (menuOpen) {
          setMenu(false);
          toggle.focus();
        }
      }
    });

    if ('ResizeObserver' in window) {
      let raf = 0;
      const observer = new ResizeObserver(() => {
        if (raf) return;
        raf = window.requestAnimationFrame(() => {
          raf = 0;
          updateOverflow();
          onChange();
        });
      });
      observer.observe(viewport);
      observer.observe(root);
    }

    loadScenario(initialScenario);

    return {
      setScenario(name) {
        loadScenario(name);
      },
      addNewProject() {
        addNewProject();
      },
      refreshVariant() {
        renderTabs({ preserveScroll: true });
      },
      refreshLayout() {
        updateOverflow();
        onChange();
      },
      getDebugState() {
        return {
          recent: [...runtime.recent],
          current: runtime.current,
          order: [...runtime.order],
          displayed: displayedKeys(),
          defaultOrder: defaultOrderKeys(),
          resetVisible: !resetItem.hidden,
          labels: Object.fromEntries(displayedKeys().map((key) => [key, labelOf(key)])),
          overflow: strip.dataset.overflow === 'true',
          canLeft: strip.dataset.canLeft === 'true',
          canRight: strip.dataset.canRight === 'true',
          scrollLeft: viewport.scrollLeft,
          dragKey: drag ? drag.key : null,
        };
      },
    };
  }

  // ───────────────────────── 外层原型工具 ─────────────────────────
  const appEl = document.getElementById('prototype-app');
  const stageEl = document.getElementById('harness-stage');
  const widthRange = document.getElementById('width-range');
  const widthReadout = document.getElementById('width-readout');
  const stageWidthLabel = document.getElementById('stage-width-label');
  const themeButtons = [...document.querySelectorAll('[data-theme-pref]')];
  const widthButtons = [...document.querySelectorAll('[data-width]')];
  const scenarioButtons = [...document.querySelectorAll('[data-scenario]')];
  const toggleMotion = document.getElementById('toggle-motion');
  const toggleContrast = document.getElementById('toggle-contrast');
  const variantLabel = document.getElementById('variant-label');
  const variantSpec = document.getElementById('variant-spec');
  const metricsEl = document.getElementById('metrics');
  const systemDark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  const params = new URLSearchParams(window.location.search);
  const initial = {
    variant: ['A', 'B', 'C'].includes(params.get('variant')) ? params.get('variant') : 'B',
    width: clampWidth(Number.parseInt(params.get('width'), 10) || 1100),
    theme: ['light', 'auto', 'dark'].includes(params.get('theme')) ? params.get('theme') : 'auto',
    scenario: Object.hasOwn(SCENARIOS, params.get('scenario')) ? params.get('scenario') : 'twenty',
    motion: params.get('motion') === 'reduce',
    contrast: params.get('contrast') === 'forced',
  };

  let prefs = { ...initial };
  let app = null;

  function clampWidth(value) {
    const number = Number.isFinite(value) ? Math.round(value) : 1100;
    return Math.min(1400, Math.max(360, number));
  }

  function resolvedTheme() {
    if (prefs.theme === 'auto') return systemDark && systemDark.matches ? 'dark' : 'light';
    return prefs.theme;
  }

  function syncURL() {
    const query = new URLSearchParams();
    query.set('variant', prefs.variant);
    query.set('width', String(prefs.width));
    query.set('scenario', prefs.scenario);
    query.set('theme', prefs.theme);
    if (prefs.motion) query.set('motion', 'reduce');
    if (prefs.contrast) query.set('contrast', 'forced');
    try {
      window.history.replaceState(null, '', `?${query.toString()}${window.location.hash}`);
    } catch {
      // file:// 下某些浏览器会拒绝 replaceState；参数仍可通过初始 URL 复现画面。
    }
  }

  function applyTheme() {
    appEl.dataset.theme = resolvedTheme();
    for (const button of themeButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.themePref === prefs.theme));
    }
  }

  function applyMotionAndContrast() {
    appEl.dataset.motion = prefs.motion ? 'reduce' : 'normal';
    appEl.dataset.contrast = prefs.contrast ? 'forced' : 'none';
    toggleMotion.checked = prefs.motion;
    toggleContrast.checked = prefs.contrast;
  }

  function updateVariantUI() {
    const meta = VARIANTS[prefs.variant];
    variantLabel.textContent = `${prefs.variant} · ${meta.name}`;
    variantSpec.textContent = `${prefs.variant} · ${meta.name} — ${meta.spec}`;
  }

  function updateWidthUI() {
    widthRange.value = String(prefs.width);
    widthReadout.textContent = `${prefs.width}px`;
    stageWidthLabel.textContent = `${prefs.width} × 自适应`;
    stageEl.style.setProperty('--stage-width', `${prefs.width}px`);
    appEl.style.width = `${prefs.width}px`;
    for (const button of widthButtons) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.width) === prefs.width));
    }
  }

  function updateScenarioUI() {
    for (const button of scenarioButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.scenario === prefs.scenario));
    }
  }

  function updateMetrics() {
    const row1 = appEl.querySelector('.toolbar-primary-row').getBoundingClientRect();
    const row2 = appEl.querySelector('.toolbar-shortcuts-row').getBoundingClientRect();
    const toolbar = appEl.querySelector('.toolbar').getBoundingClientRect();
    const strip = appEl.querySelector('.project-strip').getBoundingClientRect();
    const end = appEl.querySelector('.toolbar-end').getBoundingClientRect();
    const viewport = appEl.querySelector('.project-tabs-viewport');
    const vr = viewport.getBoundingClientRect();
    const tabs = [...viewport.querySelectorAll('.project-tab')];
    const fullVisible = tabs.filter((tab) => {
      const r = tab.getBoundingClientRect();
      return r.width > 0 && r.left >= vr.left - 0.5 && r.right <= vr.right + 0.5;
    }).length;
    const overflow = document.getElementById('project-strip').dataset.overflow === 'true';
    const n = (value) => Math.round(value * 10) / 10;
    metricsEl.textContent = `第一行 ${n(row1.height)}px · 第二行 ${n(row2.height)}px · 工具栏 ${n(toolbar.height)}px · 项目条 ${n(strip.width)}px · 右组 ${n(end.width)}px · 标签完整可见 ${fullVisible}/${tabs.length}${overflow ? ' · 已溢出' : ' · 未溢出'}`;
  }

  function setVariant(variant) {
    if (!VARIANT_ORDER.includes(variant)) return;
    prefs.variant = variant;
    appEl.dataset.variant = variant;
    app.refreshVariant();
    updateVariantUI();
    syncURL();
  }

  function cycleVariant(delta) {
    const index = VARIANT_ORDER.indexOf(prefs.variant);
    setVariant(VARIANT_ORDER[(index + delta + VARIANT_ORDER.length) % VARIANT_ORDER.length]);
  }

  function setWidth(value) {
    prefs.width = clampWidth(Number(value));
    updateWidthUI();
    app.refreshLayout();
    syncURL();
  }

  function setTheme(theme) {
    if (!['light', 'auto', 'dark'].includes(theme)) return;
    prefs.theme = theme;
    applyTheme();
    syncURL();
  }

  function setScenario(scenario) {
    if (!Object.hasOwn(SCENARIOS, scenario)) return;
    prefs.scenario = scenario;
    updateScenarioUI();
    app.setScenario(scenario);
    updateScenarioUI();
    syncURL();
  }

  // 初始状态先落到 DOM，再创建 app，避免第一帧用错宽度 / 主题。
  appEl.dataset.variant = prefs.variant;
  appEl.style.width = `${prefs.width}px`;
  stageEl.style.setProperty('--stage-width', `${prefs.width}px`);
  applyTheme();
  applyMotionAndContrast();
  updateWidthUI();
  updateVariantUI();
  updateScenarioUI();

  app = createApp(prefs.scenario, updateMetrics);
  document.getElementById('simulate-new-project').addEventListener('click', () => app.addNewProject());

  for (const button of widthButtons) {
    button.addEventListener('click', () => setWidth(button.dataset.width));
  }
  widthRange.addEventListener('input', () => setWidth(widthRange.value));
  for (const button of themeButtons) {
    button.addEventListener('click', () => setTheme(button.dataset.themePref));
  }
  for (const button of scenarioButtons) {
    button.addEventListener('click', () => setScenario(button.dataset.scenario));
  }
  toggleMotion.addEventListener('change', () => {
    prefs.motion = toggleMotion.checked;
    appEl.dataset.motion = prefs.motion ? 'reduce' : 'normal';
    syncURL();
  });
  toggleContrast.addEventListener('change', () => {
    prefs.contrast = toggleContrast.checked;
    appEl.dataset.contrast = prefs.contrast ? 'forced' : 'none';
    syncURL();
  });

  document.getElementById('variant-prev').addEventListener('click', () => cycleVariant(-1));
  document.getElementById('variant-next').addEventListener('click', () => cycleVariant(1));

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const target = event.target;
    if (target instanceof Element) {
      if (target.closest('input, textarea, select, [contenteditable]')) return;
      // 在原型面板里操作时，←/→ 留给面板自己的滚动与标签导航；外层工具条的 ←/→ 只在焦点不在面板内时切换。
      if (target.closest('#prototype-app')) return;
    }
    event.preventDefault();
    cycleVariant(event.key === 'ArrowLeft' ? -1 : 1);
  });

  if (systemDark) {
    const onSystemThemeChange = () => {
      if (prefs.theme === 'auto') applyTheme();
    };
    if (typeof systemDark.addEventListener === 'function') systemDark.addEventListener('change', onSystemThemeChange);
    else if (typeof systemDark.addListener === 'function') systemDark.addListener(onSystemThemeChange);
  }

  window.addEventListener('load', () => app.refreshLayout());
  updateMetrics();
  syncURL();

  // 只读调试入口：给手动验证或自动冒烟用，不是产品 API。
  window.__topbarPrototype = {
    getPrefs: () => ({ ...prefs, resolvedTheme: resolvedTheme() }),
    getState: () => app.getDebugState(),
    setVariant,
    setWidth,
    setTheme,
    setScenario,
  };
})();
