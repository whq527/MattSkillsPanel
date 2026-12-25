/* PROTOTYPE — 可丢弃，不进 main。
 * 问题：「Git」一级视图在宽屏（>800px）与窄栏（≤800px，至 360px）下，状态条 / Worktree 切换器 / 未提交清单 / Diff 的真实观感与手感。
 * 约束来源：#01、#02 的 ## Answer（窄栏 ≤800px 不做历史与 Diff；宽屏未提交左右分栏、历史 Fork 式上下分栏）。
 * 四个变体（?variant=A|B|C|D，D 为基于维护者反馈的 A+B 混搭候选）；
 * 所有数据均为 mock（mock-data.js），状态只在内存里。 */
(function () {
  'use strict';
  var DATA = window.GX_DATA;
  var q = new URLSearchParams(location.search);
  var VARIANTS = { A: '硬边印章', B: '账本步进', C: '轨道卡片', D: '混搭 A+B' };
  var MAX_ROWS = 2000;
  var GROUPS = [['unmerged', '合并冲突'], ['staged', '已暂存'], ['unstaged', '未暂存'], ['untracked', '未跟踪']];
  var CODE_TIP = { U: '合并冲突', M: '已修改', A: '新增', D: '已删除', R: '重命名', C: '复制', '?': '未跟踪' };
  var SCOPE = {
    staged: '已暂存变更 · 暂存区 vs HEAD',
    unstaged: '未暂存变更 · 工作区 vs 暂存区',
    untracked: '未跟踪文件（只读预览）',
    unmerged: '合并冲突 · 工作区文本（含冲突标记）',
    commit: '提交变更',
  };
  var HOSTS = { browser: '独立浏览器', vscode: 'VS Code', antigravity: 'Antigravity', codex: 'Codex' };

  var cfg = {
    variant: VARIANTS[q.get('variant')] ? q.get('variant') : 'D',
    scenario: DATA.SCN[q.get('scenario')] ? q.get('scenario') : 'dirty',
    host: HOSTS[q.get('host')] ? q.get('host') : 'browser',
    theme: q.get('theme') || 'auto',
  };
  var root = document.documentElement;
  if (cfg.theme === 'light' || cfg.theme === 'dark') root.setAttribute('data-theme', cfg.theme);
  if (q.get('reduced') === '1') root.classList.add('gx-reduced');
  if (q.get('forced') === '1') root.classList.add('gx-forced-sim');

  var scn = JSON.parse(JSON.stringify(DATA.SCN[cfg.scenario]));
  var wts = scn.worktrees.filter(function (w) { return !w.bare; });
  var currentWt = wts.find(function (w) { return w.current; }) || wts[0] || null;
  var mql = window.matchMedia('(max-width: 800px)');

  var S = {
    primary: 'git', tab: q.get('tab') === 'history' ? 'history' : 'uncommitted',
    wtId: currentWt ? currentWt.id : null, popOpen: false,
    filter: '', sel: null, wrap: false, collapsed: {},
    hFilterInput: '', hFilter: '', hBusy: false, hLimit: 50, hSel: null, hFile: null, metaOpen: false,
    splitU: null, splitH: null, splitHF: null,
    notice: null, stale: false, toastTimer: null, hTimer: null,
  };
  var statsCache = {};

  /* ---------- 小工具 ---------- */
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function $(sel, el) { return (el || document).querySelector(sel); }
  function isNarrow() { return mql.matches; }
  function curWt() { return wts.find(function (w) { return w.id === S.wtId; }) || null; }
  function entries() { return scn.status[S.wtId] || []; }
  function splitPath(p) { var i = p.lastIndexOf('/'); return i < 0 ? { dir: '', name: p } : { dir: p.slice(0, i + 1), name: p.slice(i + 1) }; }
  function rel(t) {
    var m = (DATA.BASE - t) / 60000;
    if (m < 60) return Math.max(1, Math.round(m)) + ' 分钟前';
    if (m < 60 * 24) return Math.round(m / 60) + ' 小时前';
    if (m < 60 * 24 * 30) return Math.round(m / 60 / 24) + ' 天前';
    return Math.round(m / 60 / 24 / 30) + ' 个月前';
  }
  function full(t) { var d = new Date(t); var p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); }
  function toast(msg) {
    var el = $('#gx-toast'); el.textContent = msg; el.hidden = false;
    clearTimeout(S.toastTimer); S.toastTimer = setTimeout(function () { el.hidden = true; }, 2200);
  }
  function copy(text, label) {
    var done = function () { toast('已复制' + (label ? '：' + label : '')); };
    try {
      if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(text).then(done, fallback); return; }
    } catch (e) { /* fall through */ }
    fallback();
    function fallback() {
      var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) { /* ignore */ } ta.remove(); done();
    }
  }

  /* ---------- Diff 解析与渲染 ---------- */
  function parseDiff(text) {
    var rows = [], o = 0, n = 0, adds = 0, dels = 0;
    text.split('\n').forEach(function (line) {
      var m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
      if (m) { o = +m[1]; n = +m[2]; rows.push({ t: 'hunk', s: line }); return; }
      var c = line.charAt(0);
      if (c === '+') { rows.push({ t: 'add', n: n++, s: line.slice(1) }); adds++; }
      else if (c === '-') { rows.push({ t: 'del', o: o++, s: line.slice(1) }); dels++; }
      else if (c === '\\') rows.push({ t: 'meta', s: line });
      else { rows.push({ t: 'ctx', o: o++, n: n++, s: line.slice(1) }); }
    });
    return { rows: rows, adds: adds, dels: dels };
  }
  function parsed(key) { var raw = DATA.D[key]; if (typeof raw !== 'string') return null; return statsCache[key] || (statsCache[key] = parseDiff(raw)); }
  function statText(key) { var p = parsed(key); return p ? { a: p.adds, d: p.dels } : null; }
  function truncNote(total, what) {
    return '<div class="gx-trunc" role="note"><b>已截断</b>：仅显示前 ' + MAX_ROWS + ' ' + what + '（共 ' + total + '）。为保护面板，不提供绕过上限的按钮；请在编辑器或终端查看完整内容。</div>';
  }
  function diffBody(key) {
    var raw = DATA.D[key];
    if (!raw) return '<div class="gx-ph">无可显示内容</div>';
    if (typeof raw === 'string') {
      var p = parsed(key), rows = p.rows, cut = rows.length > MAX_ROWS, show = cut ? rows.slice(0, MAX_ROWS) : rows;
      var h = cut ? truncNote(rows.length + ' 行', '行') : '';
      h += '<div class="gx-rows">' + show.map(function (r) {
        if (r.t === 'hunk') return '<div class="gx-dl gx-hunk"><span class="gx-ln"></span><span class="gx-ln"></span><span class="gx-mk"></span><code class="gx-code">' + esc(r.s) + '</code></div>';
        if (r.t === 'meta') return '<div class="gx-dl gx-meta"><span class="gx-ln"></span><span class="gx-ln"></span><span class="gx-mk"></span><code class="gx-code">' + esc(r.s) + '</code></div>';
        var mk = r.t === 'add' ? '+' : r.t === 'del' ? '-' : ' ';
        return '<div class="gx-dl gx-' + r.t + '"><span class="gx-ln">' + (r.o == null ? '' : r.o) + '</span><span class="gx-ln">' + (r.n == null ? '' : r.n) + '</span><span class="gx-mk" aria-label="' + (r.t === 'add' ? '新增' : r.t === 'del' ? '删除' : '上下文') + '">' + mk + '</span><code class="gx-code">' + (esc(r.s) || '\u200b') + '</code></div>';
      }).join('') + '</div>';
      if (cut) h += truncNote(rows.length + ' 行', '行');
      return h;
    }
    switch (raw.kind) {
      case 'binary': return '<div class="gx-ph"><b>二进制文件</b><span>不显示内容（' + esc(raw.size) + '）。</span></div>';
      case 'empty': return '<div class="gx-ph"><b>空文件</b><span>无内容可显示。</span></div>';
      case 'mode': return '<div class="gx-ph"><b>仅权限变更</b><span><code>' + raw.oldMode + '</code> → <code>' + raw.newMode + '</code>，无内容差异。</span></div>';
      case 'rename': return '<div class="gx-ph"><b>仅重命名</b><span>' + esc(raw.from) + ' → ' + esc(raw.to) + '，无内容差异。</span></div>';
      case 'untracked': case 'conflict': {
        var lines = raw.text.split('\n'), cut2 = lines.length > MAX_ROWS, sh = cut2 ? lines.slice(0, MAX_ROWS) : lines, mode = '';
        var out = (cut2 ? truncNote(lines.length + ' 行', '行') : '') + '<div class="gx-rows">';
        sh.forEach(function (s, i) {
          var cls = 'gx-dl gx-plain', mk = '';
          if (raw.kind === 'conflict') {
            if (/^<{7}/.test(s)) { mode = 'o'; cls = 'gx-dl gx-cf-m'; mk = '◀'; }
            else if (/^={7}$/.test(s)) { mode = 't'; cls = 'gx-dl gx-cf-m'; mk = '‖'; }
            else if (/^>{7}/.test(s)) { mode = ''; cls = 'gx-dl gx-cf-m'; mk = '▶'; }
            else if (mode === 'o') { cls = 'gx-dl gx-cf-o'; mk = '1'; }
            else if (mode === 't') { cls = 'gx-dl gx-cf-t'; mk = '2'; }
          }
          out += '<div class="' + cls + '"><span class="gx-ln"></span><span class="gx-ln">' + (i + 1) + '</span><span class="gx-mk">' + mk + '</span><code class="gx-code">' + (esc(s) || '\u200b') + '</code></div>';
        });
        return out + '</div>' + (cut2 ? truncNote(lines.length + ' 行', '行') : '');
      }
    }
    return '';
  }

  /* ---------- 数据派生 ---------- */
  function filteredEntries() {
    var terms = S.filter.toLowerCase().split(/\s+/).filter(Boolean);
    return entries().filter(function (x) { var p = x.path.toLowerCase(); return terms.every(function (t) { return p.indexOf(t) >= 0; }); });
  }
  function groupsOf(list) {
    return GROUPS.map(function (g) { return { key: g[0], label: g[1], items: list.filter(function (x) { return x.group === g[0]; }) }; }).filter(function (g) { return g.items.length; });
  }
  function counts() {
    var c = { unmerged: 0, staged: 0, unstaged: 0, untracked: 0 }, uniq = {};
    entries().forEach(function (x) { c[x.group]++; uniq[x.path] = 1; });
    c.total = Object.keys(uniq).length; return c;
  }
  function selEntry() { return entries().find(function (x) { return S.sel && x.group === S.sel.group && x.path === S.sel.path; }) || null; }
  function ensureSel() {
    if (S.sel && selEntry()) return;
    var f = filteredEntries(); var gs = groupsOf(f);
    S.sel = gs.length ? { group: gs[0].key, path: gs[0].items[0].path } : null;
  }
  function histList() {
    var f = S.hFilter.trim().toLowerCase(), all = DATA.commits;
    if (!f) return all;
    return all.filter(function (c) { return c.subject.toLowerCase().indexOf(f) >= 0 || c.author.toLowerCase().indexOf(f) >= 0 || c.hash.indexOf(f) === 0; });
  }
  function selCommit() { return DATA.commits.find(function (c) { return c.hash === S.hSel; }) || null; }
  function commitIndex(c) { return DATA.commits.indexOf(c); }
  function filesOfCommit(c) { return DATA.commitFiles(commitIndex(c)); }
  function ensureHSel() {
    var list = histList();
    if (S.hSel && list.some(function (c) { return c.hash === S.hSel; })) { var cc = selCommit(); var fs = filesOfCommit(cc); if (!S.hFile || !fs.some(function (f) { return f.path === S.hFile; })) S.hFile = fs.length ? fs[0].path : null; return; }
    S.hSel = list.length ? list[0].hash : null; S.metaOpen = false;
    S.hFile = null; if (S.hSel) { var fs2 = filesOfCommit(selCommit()); S.hFile = fs2.length ? fs2[0].path : null; }
  }
  function hasCommits() { return !scn.noCommits; }
  function canOpen(entry) {
    if (!entry || entry.code === 'D') return { ok: false, why: '已删除文件在磁盘上不存在' };
    if (cfg.host === 'browser' || cfg.host === 'vscode') return { ok: true };
    return { ok: false, why: '当前宿主（' + HOSTS[cfg.host] + '）不支持打开任意工作树文件，请改用「复制相对路径」' };
  }

  /* ---------- 公共片段 ---------- */
  function st(code) { var c = code === '?' ? 'q' : code; return '<span class="gx-st gx-st-' + c + '" title="' + CODE_TIP[code] + '" aria-label="' + CODE_TIP[code] + '">' + code + '</span>'; }
  function nameDir(path, orig) {
    var p = splitPath(path);
    return '<span class="gx-l1"><span class="gx-nm">' + esc(p.name) + '</span>' + (p.dir ? '<span class="gx-dir" title="' + esc(path) + '"><bdi>' + esc(p.dir) + '</bdi></span>' : '') + '</span>' +
      (orig ? '<span class="gx-orig" title="' + esc(orig + ' → ' + path) + '"><bdi>← ' + esc(orig) + '</bdi></span>' : '');
  }
  function wtLabel(w) { return w.detached ? 'detached @ ' + w.head : (w.branch || '（空分支）'); }
  function wtBadges(w) {
    var b = [w.role === 'main' ? '主工作树' : '关联'];
    if (w.current) b.push('当前项目'); if (w.id === S.wtId) b.push('观测中'); if (w.locked) b.push('已锁定'); if (w.prunable) b.push('已失效');
    return b;
  }
  function badgesHtml(arr) { return arr.map(function (t) { return '<span class="gx-tag gx-tag-' + ({ '观测中': 'obs', '已失效': 'bad', '已锁定': 'lock', '当前项目': 'cur' }[t] || 'plain') + '">' + t + '</span>'; }).join(''); }
  function refsHtml(refs) {
    var shown = refs.slice(0, 2), more = refs.length - shown.length;
    return shown.map(function (r) { return '<span class="gx-ref gx-ref-' + r.t + '" title="' + esc(r.n) + '">' + (r.t === 'tag' ? '🏷 ' : '') + esc(r.n) + '</span>'; }).join('') + (more > 0 ? '<span class="gx-ref gx-ref-more" title="' + esc(refs.slice(2).map(function (r) { return r.n; }).join(', ')) + '">+' + more + '</span>' : '');
  }
  function btn(act, label, extra, cls) { return '<button type="button" class="gx-b ' + (cls || 'gx-act') + '" data-act="' + act + '" ' + (extra || '') + '>' + label + '</button>'; }
  function observingOther() { return currentWt && S.wtId !== currentWt.id; }
  function sb() {
    var w = curWt(), c = counts();
    var branch = w ? (w.detached ? 'detached @ ' + w.head : (w.branch || scn.branch)) : scn.branch;
    return { w: w, c: c, branch: branch, detached: !!(w && w.detached), op: scn.op, up: w && w.detached ? null : scn.upstream, ahead: scn.ahead || 0, behind: scn.behind || 0, scope: scn.scope };
  }
  function summaryHtml(i, compact) {
    if (scn.repoState === 'unborn') return '<span class="gx-sum">尚无提交</span>';
    if (!i.c.total) return '<span class="gx-sum gx-sum-clean">工作区干净</span>';
    return '<span class="gx-sum">' + (i.c.unmerged ? '<b class="gx-sum-bad">冲突 ' + i.c.unmerged + '</b>' + (compact ? ' · ' : ' · ') : '') + '变更 ' + i.c.total + '</span>';
  }
  function syncHtml(i) { return (i.ahead || i.behind) ? '<span class="gx-sync" title="上游 ' + esc(i.up || '') + '">↑' + i.ahead + ' ↓' + i.behind + '</span>' : ''; }
  function opHtml(i) { return i.op ? '<span class="gx-op" title="进行中的操作：' + i.op + '">' + i.op + '</span>' : ''; }
  function scopeHtml(i) { return i.scope ? '<span class="gx-scope" title="仅限子目录：' + esc(i.scope) + '（pathspec 限定，不展示上级仓库其他目录）">' + (isNarrow() ? '子目录' : '仅限子目录：' + esc(i.scope)) + '</span>' : ''; }
  function branchBtn(i, cls) {
    var tip = '点击复制' + (i.detached ? '短 hash' : '分支名') + '：' + i.branch;
    return '<button type="button" class="gx-b ' + cls + '" data-act="copy-branch" title="' + esc(tip) + '"><span class="gx-brglyph" aria-hidden="true">⎇</span><span class="gx-brname">' + esc(i.branch) + '</span></button>';
  }
  function noticeHtml() {
    if (!S.notice) return '';
    return '<div class="gx-notice gx-notice-' + S.notice.kind + '" role="status"><span>' + esc(S.notice.text) + '</span><button type="button" class="gx-b gx-x" data-act="dismiss" aria-label="关闭提示">×</button></div>';
  }
  function emptyRepoHtml() {
    var m = {
      'not-a-repo': ['当前目录不是 Git 仓库', '「Git」视图只观测 Git 仓库；「任务」「文档」不受影响。可在顶栏切换到某个 Git 项目，或在该目录执行 git init。'],
      'git-unavailable': ['未检测到 git 命令', '请安装 Git 并确认其在 PATH 中，然后点击顶栏「刷新」。面板其余功能不受影响。'],
      'subdir-missing': ['该工作树中不存在子目录 ' + (scn.scope || ''), '已按子目录限定观测，不会自动放宽到整个仓库。可用上方切换器回到包含该子目录的工作树。'],
    }[scn.repoState];
    return '<div class="gx-empty gx-empty-bad" role="status"><b>' + m[0] + '</b><span>' + m[1] + '</span></div>';
  }

  /* ---------- Worktree 切换器（三种形态） ---------- */
  function showSwitch() { return wts.length >= 2 && (scn.repoState === 'ready' || scn.repoState === 'subdir-missing'); }
  function wtItemsPop() {
    return wts.map(function (w) {
      var dis = w.prunable;
      return '<div class="gx-wtitem' + (w.id === S.wtId ? ' is-obs' : '') + (dis ? ' is-dis' : '') + '" role="menuitem">' +
        '<button type="button" class="gx-b gx-wtmain" data-act="wt" data-id="' + w.id + '"' + (dis ? ' disabled aria-disabled="true" title="工作树已失效（prunable），不可切入"' : ' title="' + esc(w.path) + '"') + '>' +
        '<span class="gx-wtl1"><span class="gx-wtbr">' + esc(wtLabel(w)) + '</span>' + badgesHtml(wtBadges(w)) + '</span>' +
        (isNarrow() ? '' : '<span class="gx-wtl2" title="' + esc(w.path) + '"><bdi>' + esc(w.short) + '</bdi></span>') + '</button>' +
        (isNarrow() ? '' : '<button type="button" class="gx-b gx-wtcopy" data-act="copy-wt" data-id="' + w.id + '" title="复制路径：' + esc(w.path) + '" aria-label="复制路径">复制路径</button>') + '</div>';
    }).join('');
  }
  function switchA() {
    var w = curWt(), oth = observingOther();
    return '<div class="gx-a-wt' + (oth ? ' is-other' : '') + '"><button type="button" class="gx-b gx-a-wtbtn" data-act="wt-toggle" aria-haspopup="menu" aria-expanded="' + S.popOpen + '" data-fk="wtbtn" title="' + esc(w ? w.path : '') + '">' +
      '<span aria-hidden="true">◫</span><span class="gx-wtname">' + esc(w ? w.short : '') + '</span>' + (oth ? '<span class="gx-tag gx-tag-obs">观测中</span>' : '') + '<span class="gx-wtcnt">' + wts.length + '</span><span aria-hidden="true">▾</span></button>' +
      (S.popOpen ? '<div class="gx-pop" role="menu" aria-label="选择观测工作树">' + wtItemsPop() + '</div>' : '') + '</div>';
  }
  function switchD(i) {
    var w = curWt(), oth = observingOther();
    var popHead = '<div class="gx-pop-head"><span class="gx-pop-title">观测工作树（' + wts.length + '）</span>' +
      '<button type="button" class="gx-b gx-wtcopy gx-pop-copybr" data-act="copy-branch" title="复制当前分支名或短 hash：' + esc(i.branch) + '">复制分支</button></div>';
    return '<div class="gx-a-wt gx-d-wt' + (oth ? ' is-other' : '') + '"><button type="button" class="gx-b gx-a-wtbtn gx-d-wtbtn" data-act="wt-toggle" aria-haspopup="menu" aria-expanded="' + S.popOpen + '" data-fk="wtbtn" title="点击切换观测工作树（当前：' + esc(w ? w.path : '') + '）">' +
      '<span aria-hidden="true">◫</span><span class="gx-wtname">' + esc(i.branch) + '</span>' + (oth ? '<span class="gx-tag gx-tag-obs">观测中</span>' : '') + '<span class="gx-wtcnt">' + wts.length + '</span><span aria-hidden="true">▾</span></button>' +
      (S.popOpen ? '<div class="gx-pop gx-pop-left" role="menu" aria-label="选择观测工作树">' + popHead + wtItemsPop() + '</div>' : '') + '</div>';
  }
  function splitterHtml(id, orient, label) {
    return '<div class="gx-split gx-split-' + orient + '" data-split="' + id + '" role="separator" tabindex="0" aria-orientation="' + (orient === 'v' ? 'vertical' : 'horizontal') + '" aria-label="' + label + '" title="拖拽调整大小；双击复位；支持方向键"></div>';
  }
  function switchB() {
    var oth = observingOther(), w = curWt(), usable = wts.filter(function (x) { return !x.prunable; }), idx = usable.indexOf(w) + 1;
    return '<div class="gx-b-step' + (oth ? ' is-other' : '') + '" role="group" aria-label="观测工作树"><button type="button" class="gx-b gx-b-stepbtn" data-act="wt-step" data-dir="-1" aria-label="上一个工作树" title="上一个工作树">‹</button>' +
      '<button type="button" class="gx-b gx-b-stepname" data-act="wt-toggle" aria-haspopup="menu" aria-expanded="' + S.popOpen + '" data-fk="wtbtn" title="' + esc(w ? w.path : '') + '"><span class="gx-b-stepidx">' + idx + '/' + usable.length + '</span> <span class="gx-wtname">' + esc(w ? wtLabel(w) : '') + '</span>' + (oth ? ' <span class="gx-tag gx-tag-obs">观测中</span>' : '') + '</button>' +
      '<button type="button" class="gx-b gx-b-stepbtn" data-act="wt-step" data-dir="1" aria-label="下一个工作树" title="下一个工作树">›</button>' +
      (S.popOpen ? '<div class="gx-pop" role="menu" aria-label="选择观测工作树">' + wtItemsPop() + '</div>' : '') + '</div>';
  }
  function switchC() {
    var w = curWt();
    return '<div class="gx-c-rail" role="group" aria-label="选择观测工作树"><div class="gx-c-chips">' + wts.map(function (x) {
      var on = x.id === S.wtId;
      return '<button type="button" class="gx-b gx-c-chip' + (on ? ' is-on' : '') + '" data-act="wt" data-id="' + x.id + '" aria-pressed="' + on + '"' + (x.prunable ? ' disabled title="工作树已失效（prunable），不可切入"' : ' title="' + esc(x.path) + '"') + '>' +
        '<span class="gx-c-chipbr">' + esc(wtLabel(x)) + '</span>' + (x.role === 'main' ? '<span class="gx-c-dot" title="主工作树">主</span>' : '') + (x.current ? '<span class="gx-c-dot gx-c-dot-cur" title="当前项目">当前</span>' : '') + (on && !x.current ? '<span class="gx-c-dot gx-c-dot-obs" title="观测中（非当前项目工作树）">观测中</span>' : '') + (x.locked ? '<span class="gx-c-dot" title="已锁定">🔒</span>' : '') + (x.prunable ? '<span class="gx-c-dot gx-c-dot-bad">已失效</span>' : '') + '</button>';
    }).join('') + '</div>' + (isNarrow() ? '' : '<div class="gx-c-wtinfo"><span class="gx-c-wtpath" title="' + esc(w ? w.path : '') + '"><bdi>' + esc(w ? w.path : '') + '</bdi></span>' + btn('copy-wt', '复制路径', 'data-id="' + (w ? w.id : '') + '"', 'gx-act gx-sm') + '</div>') + '</div>';
  }

  /* ---------- 文件行 / 分组 ---------- */
  function rowActions(x) {
    var o = canOpen(x);
    return '<span class="gx-rowacts">' + btn('copy-path', '复制路径', 'data-p="' + esc(x.path) + '" title="复制相对路径：' + esc(x.path) + '"', 'gx-act gx-sm') +
      '<button type="button" class="gx-b gx-act gx-sm" data-act="open" data-g="' + x.group + '" data-p="' + esc(x.path) + '"' + (o.ok ? ' title="用默认编辑器打开原文件"' : ' disabled aria-disabled="true" title="' + esc(o.why) + '"') + '>打开</button></span>';
  }
  function fileRow(x, v) {
    var on = S.sel && S.sel.group === x.group && S.sel.path === x.path;
    return '<div class="gx-row gx-row-' + v + (on ? ' is-sel' : '') + '" role="option" tabindex="0" aria-selected="' + !!on + '" data-act="select" data-g="' + x.group + '" data-p="' + esc(x.path) + '" data-fk="r:' + x.group + ':' + esc(x.path) + '">' +
      st(x.code) + '<span class="gx-rowtxt">' + nameDir(x.path, x.orig) + '</span>' + (x.peer ? '<span class="gx-mm" title="同一文件另有' + (x.peer === 'staged' ? '已暂存' : '未暂存') + '改动">MM</span>' : '') + (isNarrow() && on ? rowActions(x) : '') + '</div>';
  }
  function groupBlock(g, v) {
    var collapsible = v === 'C', closed = collapsible && S.collapsed[g.key];
    var head = collapsible
      ? '<button type="button" class="gx-b gx-gh gx-gh-C gx-gh-' + g.key + '" data-act="collapse" data-g="' + g.key + '" aria-expanded="' + !closed + '"><span class="gx-chev" aria-hidden="true">' + (closed ? '▸' : '▾') + '</span><span class="gx-ghl">' + g.label + '</span><span class="gx-ghc">' + g.items.length + '</span></button>'
      : '<div class="gx-gh gx-gh-' + v + ' gx-gh-' + g.key + '" role="presentation"><span class="gx-ghl">' + g.label + '</span><span class="gx-ghc">' + g.items.length + '</span></div>';
    return '<div class="gx-group gx-group-' + g.key + '" role="group" aria-label="' + g.label + '">' + head + (closed ? '' : g.items.map(function (x) { return fileRow(x, v); }).join('')) + '</div>';
  }
  function filterBox() {
    return '<div class="gx-filter"><input type="search" id="gx-filter" data-in="filter" value="' + esc(S.filter) + '" placeholder="过滤文件路径（空格分隔多个词）" autocomplete="off" spellcheck="false" aria-label="过滤未提交文件路径">' + (S.filter ? '<button type="button" class="gx-b gx-clear" data-act="clear-filter" aria-label="清空过滤">移除</button>' : '') + '</div>';
  }
  function uncommittedList(v) {
    var all = entries();
    if (!all.length) return cleanState(v);
    var f = filteredEntries(), gs = groupsOf(f);
    return filterBox() + (gs.length ? '<div class="gx-list" role="listbox" aria-label="未提交文件">' + gs.map(function (g) { return groupBlock(g, v); }).join('') + '</div>' : '<div class="gx-empty">没有匹配「' + esc(S.filter) + '」的文件。</div>');
  }
  function cleanState(v) {
    if (isNarrow()) return '<div class="gx-empty gx-empty-ok"><b>' + (scn.repoState === 'unborn' ? '尚无提交记录' : '工作区干净') + '</b><span>如需查看 Diff 或历史，请在宽屏 / 全页入口打开。</span></div>';
    if (scn.repoState === 'unborn') return '<div class="gx-empty gx-empty-ok"><b>尚无提交记录</b><span>工作区也没有未提交变更。</span></div>';
    return '<div class="gx-empty gx-empty-ok"><b>工作区干净，暂无未提交变更</b><span>可以去看看历史提交。</span>' + btn('seg', '查看历史 →', 'data-v="history"', 'gx-act') + '</div>';
  }

  /* ---------- Diff 头 / 面板 ---------- */
  function wrapBtn() { return '<button type="button" class="gx-b gx-act gx-sm gx-toggle" data-act="wrap" aria-pressed="' + S.wrap + '" title="自动折行（会话内有效，不落盘）">' + (S.wrap ? '✓ ' : '') + '自动折行</button>'; }
  function statsHtml(key) { var s = statText(key); return s ? '<span class="gx-stat"><b class="gx-sa">+' + s.a + '</b> / <b class="gx-sd">-' + s.d + '</b></span>' : ''; }
  function uncommittedDetail(v) {
    var x = selEntry();
    if (!x) return '<div class="gx-ph gx-ph-main"><b>选择左侧文件查看 Diff</b></div>';
    var o = canOpen(x), p = splitPath(x.path);
    var peer = x.peer ? btn('peer', '切到' + (x.peer === 'staged' ? '已暂存' : '未暂存') + '变更 ⇄', 'data-g="' + x.peer + '" data-p="' + esc(x.path) + '"', 'gx-act gx-sm') : '';
    return '<div class="gx-dhead gx-dhead-' + v + '"><div class="gx-dtitle"><span class="gx-scopebadge gx-scope-' + x.group + '">' + SCOPE[x.group] + '</span>' + st(x.code) + '<span class="gx-dpath" title="' + esc(x.path) + '"><span class="gx-dir"><bdi>' + esc(p.dir) + '</bdi></span><b>' + esc(p.name) + '</b></span>' + statsHtml(x.diff) + '</div>' +
      '<div class="gx-dacts">' + peer + btn('copy-path', '复制相对路径', 'data-p="' + esc(x.path) + '"', 'gx-act gx-sm') +
      '<button type="button" class="gx-b gx-act gx-sm" data-act="open" data-g="' + x.group + '" data-p="' + esc(x.path) + '"' + (o.ok ? '' : ' disabled aria-disabled="true"') + ' title="' + esc(o.ok ? '用默认编辑器打开原文件' : o.why) + '">打开原文件</button>' + wrapBtn() + '</div></div>' +
      (x.orig ? '<div class="gx-renamebar">重命名：<code>' + esc(x.orig) + '</code> → <code>' + esc(x.path) + '</code></div>' : '') +
      '<div class="gx-diffscroll' + (S.wrap ? ' is-wrap' : '') + '" id="gx-diff-scroll" tabindex="0" aria-label="Diff 内容">' + diffBody(x.diff) + '</div>';
  }
  function commitDetail(v) {
    var c = selCommit();
    if (!c) return '<div class="gx-ph gx-ph-main"><b>' + (hasCommits() ? '没有匹配的提交' : '尚无提交记录') + '</b></div>';
    var files = filesOfCommit(c), cf = files.find(function (f) { return f.path === S.hFile; });
    var h7 = c.hash.slice(0, 7), isMerge = c.parents.length > 1;
    var strip = '<div class="gx-csum gx-csum-' + v + '"><button type="button" class="gx-b gx-chash" data-act="copy-hash" data-h="' + c.hash + '" title="复制 7 位短 hash">' + h7 + '</button><span class="gx-csubj" title="' + esc(c.subject) + '">' + esc(c.subject) + '</span><span class="gx-cmeta">' + esc(c.author) + ' · ' + rel(c.time) + '</span>' +
      (isMerge ? '<span class="gx-tag gx-tag-merge">Merge</span>' : '') + btn('copy-summary', '复制摘要', 'data-h="' + c.hash + '"', 'gx-act gx-sm') +
      '<button type="button" class="gx-b gx-act gx-sm" data-act="meta" aria-expanded="' + S.metaOpen + '" data-fk="meta">' + (S.metaOpen ? '收起详情 ▴' : '展开详情 ▾') + '</button></div>';
    var meta = S.metaOpen ? '<div class="gx-cmetapanel gx-cmetapanel-' + v + '"><dl><dt>完整 hash</dt><dd><code>' + c.hash + '</code> ' + btn('copy-full', '复制完整 hash', 'data-h="' + c.hash + '"', 'gx-act gx-sm') + '</dd><dt>作者</dt><dd>' + esc(c.author) + ' &lt;' + esc(c.email) + '&gt;</dd><dt>提交时间</dt><dd>' + full(c.time) + '</dd><dt>父提交</dt><dd>' + c.parents.map(function (p) { return '<code>' + p.slice(0, 7) + '</code>'; }).join(' ') + (isMerge ? '（下方变更相对第一父提交）' : '') + '</dd><dt>说明</dt><dd><pre>' + esc(c.subject + (c.body ? '\n\n' + c.body : '')) + '</pre></dd></dl></div>' : '';
    var fl = files.length ? files.map(function (f) {
      var on = f.path === S.hFile, s = statText(f.diff), p = splitPath(f.path);
      return '<div class="gx-row gx-row-' + v + (on ? ' is-sel' : '') + '" role="option" tabindex="0" aria-selected="' + on + '" data-act="cfile" data-p="' + esc(f.path) + '" data-fk="cf:' + esc(f.path) + '">' + st(f.code) + '<span class="gx-rowtxt">' + nameDir(f.path, f.orig) + '</span>' + (s ? '<span class="gx-fstat"><b class="gx-sa">+' + s.a + '</b><b class="gx-sd">-' + s.d + '</b></span>' : '') + '</div>';
    }).join('') : '<div class="gx-empty"><b>该提交没有文件变更</b></div>';
    var right = '';
    if (cf) {
      var p2 = splitPath(cf.path);
      right = '<div class="gx-dhead gx-dhead-' + v + '"><div class="gx-dtitle"><span class="gx-scopebadge gx-scope-commit">' + SCOPE.commit + (isMerge ? '（相对第一父提交）' : '') + '</span>' + st(cf.code) + '<span class="gx-dpath" title="' + esc(cf.path) + '"><span class="gx-dir"><bdi>' + esc(p2.dir) + '</bdi></span><b>' + esc(p2.name) + '</b></span>' + statsHtml(cf.diff) + '</div><div class="gx-dacts">' + btn('copy-path', '复制相对路径', 'data-p="' + esc(cf.path) + '"', 'gx-act gx-sm') + wrapBtn() + '</div></div>' +
        '<div class="gx-diffscroll' + (S.wrap ? ' is-wrap' : '') + '" id="gx-diff-scroll" tabindex="0">' + diffBody(cf.diff) + '</div>';
    } else right = '<div class="gx-ph gx-ph-main"><b>无文件变更</b><span>空提交没有可显示的 Diff。</span></div>';
    return strip + meta + (cfg.variant === 'D'
      ? '<div class="gx-csplit gx-d-csplit"><div class="gx-cfiles" id="gx-files-scroll" role="listbox" aria-label="变更文件">' + fl + '</div>' + splitterHtml('hf', 'v', '调整变更文件与 Diff 宽度') + '<div class="gx-cdiff">' + right + '</div></div>'
      : '<div class="gx-csplit"><div class="gx-cfiles" id="gx-files-scroll" role="listbox" aria-label="变更文件">' + fl + '</div><div class="gx-cdiff">' + right + '</div></div>');
  }
  function histFilterBox() {
    return '<div class="gx-filter"><input type="search" id="gx-hfilter" data-in="hfilter" value="' + esc(S.hFilterInput) + '" placeholder="过滤提交：说明 / 作者 / hash 前缀（服务端，约 300ms 防抖）" autocomplete="off" spellcheck="false" aria-label="过滤历史提交">' + (S.hFilterInput ? '<button type="button" class="gx-b gx-clear" data-act="clear-hfilter" aria-label="清空提交过滤">移除</button>' : '') + (S.hBusy ? '<span class="gx-busy">查询中…</span>' : '') + '</div>';
  }
  function histList_html(v) {
    if (!hasCommits()) return '<div class="gx-empty gx-empty-ok"><b>尚无提交记录</b></div>';
    var list = histList(), shown = list.slice(0, S.hLimit);
    if (!list.length) return '<div class="gx-empty">没有匹配「' + esc(S.hFilter) + '」的提交。</div>';
    return '<div class="gx-clist" role="listbox" aria-label="历史提交">' + shown.map(function (c) {
      var on = c.hash === S.hSel;
      return '<div class="gx-crow gx-crow-' + v + (on ? ' is-sel' : '') + '" role="option" tabindex="0" aria-selected="' + on + '" data-act="commit" data-h="' + c.hash + '" data-fk="c:' + c.hash + '"><code class="gx-hash">' + c.hash.slice(0, 7) + '</code><span class="gx-subj" title="' + esc(c.subject) + '">' + esc(c.subject) + '</span><span class="gx-refs">' + (c.parents.length > 1 ? '<span class="gx-tag gx-tag-merge">Merge</span>' : '') + refsHtml(c.refs) + '</span><span class="gx-auth">' + esc(c.author) + '</span><time class="gx-time" title="' + full(c.time) + '">' + rel(c.time) + '</time></div>';
    }).join('') + '<div class="gx-more">' + (shown.length < list.length ? btn('more', '加载更多（再 50 条）', '', 'gx-act') + '<span class="gx-morenote">已显示 ' + shown.length + ' / ' + list.length + '</span>' : '<span class="gx-morenote">已显示全部提交（共 ' + list.length + ' 条）</span>') + '</div></div>';
  }

  /* ---------- 状态条（三种） ---------- */
  function statusA(i) {
    if (!i.w && scn.repoState !== 'ready') return '<div class="gx-bar gx-a-bar"><span class="gx-tag gx-tag-bad">' + (scn.repoState === 'git-unavailable' ? '缺 git' : '非 Git 仓库') + '</span></div>';
    return '<div class="gx-bar gx-a-bar">' + branchBtn(i, 'gx-a-branch') + opHtml(i) + syncHtml(i) + summaryHtml(i) + scopeHtml(i) + (showSwitch() ? switchA() : '') + '</div>';
  }
  function statusB(i) {
    if (!i.w && scn.repoState !== 'ready') return '<div class="gx-bar gx-b-bar"><span class="gx-tag gx-tag-bad">' + (scn.repoState === 'git-unavailable' ? '缺 git' : '非 Git 仓库') + '</span></div>';
    var tabs = isNarrow() ? '' : '<nav class="gx-b-tabs" role="tablist" aria-label="Git 二级视图">' + subTab('uncommitted', '未提交', i.c.total) + subTab('history', '历史', null) + '</nav>';
    return '<div class="gx-bar gx-b-bar"><div class="gx-b-line">' + branchBtn(i, 'gx-b-branch') + opHtml(i) + syncHtml(i) + '<span class="gx-sep">│</span>' + summaryHtml(i) + scopeHtml(i) + tabs + '</div>' + (showSwitch() ? '<div class="gx-b-line gx-b-line2">' + switchB() + '</div>' : '') + '</div>';
  }
  function statusC(i) {
    if (!i.w && scn.repoState !== 'ready') return '<div class="gx-bar gx-c-bar"><span class="gx-tag gx-tag-bad">' + (scn.repoState === 'git-unavailable' ? '缺 git' : '非 Git 仓库') + '</span></div>';
    var tiles = [['unmerged', '冲突'], ['staged', '已暂存'], ['unstaged', '未暂存'], ['untracked', '未跟踪']].map(function (t) { return '<span class="gx-c-tile gx-c-tile-' + t[0] + (i.c[t[0]] ? '' : ' is-zero') + '"><b>' + i.c[t[0]] + '</b><small>' + t[1] + '</small></span>'; }).join('');
    return '<div class="gx-bar gx-c-bar"><div class="gx-c-top">' + branchBtn(i, 'gx-c-branch') + opHtml(i) + syncHtml(i) + scopeHtml(i) + '</div>' + (i.c.total || isNarrow() === false ? '<div class="gx-c-tiles" aria-label="变更计数">' + tiles + '</div>' : '') + (showSwitch() ? switchC() : '') + '</div>';
  }
  function statusD(i) {
    if (!i.w && scn.repoState !== 'ready') return '<div class="gx-bar gx-a-bar gx-d-bar"><span class="gx-tag gx-tag-bad">' + (scn.repoState === 'git-unavailable' ? '缺 git' : '非 Git 仓库') + '</span></div>';
    var first = showSwitch() ? switchD(i) : branchBtn(i, 'gx-a-branch');
    var tabs = isNarrow() ? '' : '<nav class="gx-b-tabs gx-d-tabs" role="tablist" aria-label="Git 二级视图">' + subTab('uncommitted', '未提交', i.c.total) + subTab('history', '历史', null) + '</nav>';
    return '<div class="gx-bar gx-a-bar gx-d-bar">' + first + opHtml(i) + syncHtml(i) + summaryHtml(i) + scopeHtml(i) + tabs + '</div>';
  }
  function subTab(v, label, n) {
    var on = S.tab === v;
    return '<button type="button" class="gx-b gx-subtab" role="tab" aria-selected="' + on + '" data-act="seg" data-v="' + v + '" data-fk="seg:' + v + '">' + label + (n != null ? '<span class="gx-subcnt">' + n + '</span>' : '') + '</button>';
  }
  function segA(i) { return '<div class="gx-a-seg" role="tablist" aria-label="Git 二级视图">' + subTab('uncommitted', '未提交', i.c.total) + subTab('history', '历史', null) + '</div>'; }
  function segC(i) { return '<div class="gx-c-seg" role="tablist" aria-label="Git 二级视图">' + subTab('uncommitted', '未提交', i.c.total) + subTab('history', '历史', null) + '</div>'; }

  /* ---------- 主体（宽 / 窄 × 三变体） ---------- */
  function narrowHint() { return '<p class="gx-hint">窄栏仅展示未提交文件清单；如需查看 Diff 或历史，请在宽屏 / 全页入口打开。</p>'; }
  function body(v, i) {
    if (scn.repoState !== 'ready' && scn.repoState !== 'unborn') return emptyRepoHtml();
    var rv = v === 'D' ? 'B' : v;
    if (isNarrow()) {
      var list = uncommittedList(rv);
      if (v === 'A') return '<section class="list-panel gx-a-panel"><div class="panel-heading"><h2>未提交</h2><p>' + (i.c.total ? '共 ' + i.c.total + ' 个文件' : '无变更') + '</p></div><div class="gx-a-pbody">' + list + narrowHint() + '</div></section>';
      if (v === 'B' || v === 'D') return '<section class="gx-b-panel"><div class="gx-b-pbody">' + list + narrowHint() + '</div></section>';
      return '<section class="gx-c-panel"><div class="gx-c-phead"><h2>未提交</h2></div><div class="gx-c-pbody">' + list + narrowHint() + '</div></section>';
    }
    var hist = S.tab === 'history';
    if (hist) { ensureHSel(); return histWide(v); }
    ensureSel();
    var l = uncommittedList(rv), d = entries().length ? uncommittedDetail(rv) : '<div class="gx-ph gx-ph-main"><b>没有可预览的变更</b></div>';
    if (v === 'A') return '<div class="gx-cols gx-a-cols"><section class="list-panel"><div class="panel-heading"><h2>未提交</h2><p>' + (i.c.total ? '共 ' + i.c.total + ' 个文件' : '无变更') + '</p></div><div class="list-scroll gx-pscroll" id="gx-list-scroll">' + l + '</div></section><section class="preview-panel gx-pcol">' + d + '</section></div>';
    if (v === 'B') return '<div class="gx-cols gx-b-cols"><section class="gx-b-left"><div class="gx-pscroll" id="gx-list-scroll">' + l + '</div></section><section class="gx-b-right gx-pcol">' + d + '</section></div>';
    if (v === 'D') return '<div class="gx-cols gx-b-cols gx-d-cols"><section class="gx-b-left"><div class="gx-pscroll" id="gx-list-scroll">' + l + '</div></section>' + splitterHtml('u', 'v', '调整文件列表与 Diff 宽度') + '<section class="gx-b-right gx-pcol">' + d + '</section></div>';
    return '<div class="gx-cols gx-c-cols"><section class="gx-c-card gx-c-left"><div class="gx-pscroll" id="gx-list-scroll">' + l + '</div></section><section class="gx-c-card gx-pcol">' + d + '</section></div>';
  }
  function histWide(v) {
    var rv = v === 'D' ? 'B' : v;
    var top = histFilterBox() + '<div class="gx-pscroll gx-hscroll" id="gx-hist-scroll">' + histList_html(rv) + '</div>', bot = commitDetail(rv);
    if (v === 'A') return '<div class="gx-hist gx-a-hist"><section class="list-panel gx-htop"><div class="panel-heading"><h2>历史提交</h2><p>当前 HEAD · 每页 50 条</p></div>' + top + '</section><section class="preview-panel gx-hbot">' + bot + '</section></div>';
    if (v === 'B') return '<div class="gx-hist gx-b-hist"><section class="gx-htop gx-b-htop">' + top + '</section><section class="gx-hbot gx-b-hbot">' + bot + '</section></div>';
    if (v === 'D') return '<div class="gx-hist gx-b-hist gx-d-hist"><section class="gx-htop gx-b-htop gx-d-htop">' + top + '</section>' + splitterHtml('h', 'h', '调整提交列表与详情高度') + '<section class="gx-hbot gx-b-hbot">' + bot + '</section></div>';
    return '<div class="gx-hist gx-c-hist"><section class="gx-c-card gx-htop">' + top + '</section><section class="gx-c-card gx-hbot">' + bot + '</section></div>';
  }

  /* ---------- 根渲染 ---------- */
  function keepScroll() {
    var m = {}; ['gx-list-scroll', 'gx-diff-scroll', 'gx-hist-scroll', 'gx-files-scroll'].forEach(function (id) { var el = document.getElementById(id); if (el) m[id] = [el.scrollTop, el.scrollLeft]; }); return m;
  }
  function render() {
    var host = $('#gx-view'); if (!host) return;
    // 一级标签
    document.querySelectorAll('.primary-tab').forEach(function (b) { var on = b.dataset.primaryView === S.primary; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; });
    if (S.primary !== 'git') { host.innerHTML = '<div class="gx-stub">（「' + (S.primary === 'tasks' ? '任务' : '文档') + '」视图占位——原型只关心「Git」。试试点顶栏「刷新」再切回「Git」，看过期自动刷新。）</div>'; return; }
    var ae = document.activeElement, fk = ae && ae.getAttribute && ae.getAttribute('data-fk'), fid = ae && ae.id, ss = ae && ae.selectionStart, se = ae && ae.selectionEnd;
    var sc = keepScroll(), winY = window.scrollY;
    var v = cfg.variant, i = sb();
    var bar = v === 'A' ? statusA(i) : v === 'B' ? statusB(i) : v === 'D' ? statusD(i) : statusC(i);
    var seg = '';
    if (!isNarrow() && (scn.repoState === 'ready' || scn.repoState === 'unborn') && v !== 'B' && v !== 'D') seg = v === 'A' ? segA(i) : segC(i);
    host.innerHTML = '<section class="gx gx-v-' + v + (isNarrow() ? ' is-narrow' : ' is-wide') + '" aria-label="Git 视图">' + noticeHtml() + bar + seg + '<div class="gx-main">' + body(v, i) + '</div></section>';
    applySplits();
    Object.keys(sc).forEach(function (id) { var el = document.getElementById(id); if (el) { el.scrollTop = sc[id][0]; el.scrollLeft = sc[id][1]; } });
    window.scrollTo(0, winY);
    var re = (fid && document.getElementById(fid)) || (fk && document.querySelector('[data-fk="' + fk.replace(/"/g, '\\"') + '"]'));
    if (re) { re.focus({ preventScroll: true }); if (ss != null) { try { re.setSelectionRange(ss, se); } catch (e) { /* ignore */ } } }
  }

  /* ---------- 动作 ---------- */
  function resetSel() { S.sel = null; S.hSel = null; S.hFile = null; S.filter = ''; }
  function refresh(manual) {
    var w = curWt();
    if (S.primary !== 'git') { S.stale = true; toast('「Git」已标记为过期，下次切回将自动刷新'); return; }
    if (w && w.prunable) {
      var gone = w; S.wtId = currentWt.id; resetSel();
      S.notice = { kind: 'warn', text: '原观测工作树「' + gone.short + '」已移除或不可访问，已切回当前项目工作树。' };
      render(); return;
    }
    S.stale = false; toast(manual ? '已刷新 Git 状态（保留选中项）' : '已自动刷新（切回时发现过期）'); render();
  }
  function setPrimary(v) {
    S.primary = v; render();
    if (v === 'git' && S.stale) refresh(false);
  }
  function actCopyWt(id) { var w = wts.find(function (x) { return x.id === id; }); if (w) copy(w.path, '路径'); }
  function stepWt(dir) {
    var usable = wts.filter(function (x) { return !x.prunable; }), idx = usable.findIndex(function (x) { return x.id === S.wtId; });
    var next = usable[(idx + dir + usable.length) % usable.length]; S.wtId = next.id; resetSel(); S.notice = null;
  }
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest('[data-act]');
    if (S.popOpen && !ev.target.closest('.gx-pop') && !(t && t.dataset.act === 'wt-toggle')) { S.popOpen = false; if (!t) { render(); return; } }
    if (!t) return;
    var a = t.dataset.act, d = t.dataset;
    switch (a) {
      case 'seg': S.tab = d.v; break;
      case 'select': S.sel = { group: d.g, path: d.p }; break;
      case 'peer': S.sel = { group: d.g, path: d.p }; break;
      case 'copy-path': copy(d.p, d.p); return;
      case 'copy-branch': copy(sb().branch, '分支'); return;
      case 'copy-hash': copy(d.h.slice(0, 7), '短 hash'); return;
      case 'copy-full': copy(d.h, '完整 hash'); return;
      case 'copy-summary': var c = DATA.commits.find(function (x) { return x.hash === d.h; }); copy(c.hash.slice(0, 7) + ' ' + c.subject, '提交摘要'); return;
      case 'copy-wt': actCopyWt(d.id); return;
      case 'open': toast('（原型）已请求用默认编辑器打开：' + d.p); return;
      case 'wt-toggle': S.popOpen = !S.popOpen; break;
      case 'wt': S.wtId = d.id; S.popOpen = false; resetSel(); S.notice = null; break;
      case 'wt-step': stepWt(+d.dir); break;
      case 'collapse': S.collapsed[d.g] = !S.collapsed[d.g]; break;
      case 'wrap': S.wrap = !S.wrap; break;
      case 'commit': S.hSel = d.h; S.hFile = null; S.metaOpen = false; break;
      case 'cfile': S.hFile = d.p; break;
      case 'meta': S.metaOpen = !S.metaOpen; break;
      case 'more': S.hLimit += 50; break;
      case 'dismiss': S.notice = null; break;
      case 'clear-filter': S.filter = ''; break;
      case 'clear-hfilter': S.hFilterInput = ''; S.hFilter = ''; S.hLimit = 50; S.hSel = null; break;
      default: return;
    }
    render();
  });
  document.addEventListener('input', function (ev) {
    var t = ev.target;
    if (t.dataset.in === 'filter') { S.filter = t.value; S.sel = null; render(); }
    else if (t.dataset.in === 'hfilter') {
      S.hFilterInput = t.value; S.hBusy = true; render();
      clearTimeout(S.hTimer);
      S.hTimer = setTimeout(function () { S.hFilter = S.hFilterInput; S.hBusy = false; S.hLimit = 50; S.hSel = null; render(); }, 300);
    }
  });
  /* ---------- 拖拽分隔条（变体 D） ---------- */
  var SPLIT_DEF = { u: 320, h: 38, hf: 260 };
  function applySplits() {
    var gx = $('.gx'); if (!gx) return;
    if (S.splitU != null) gx.style.setProperty('--gx-du', S.splitU + 'px'); else gx.style.removeProperty('--gx-du');
    if (S.splitH != null) gx.style.setProperty('--gx-dh', S.splitH + '%'); else gx.style.removeProperty('--gx-dh');
    if (S.splitHF != null) gx.style.setProperty('--gx-dhf', S.splitHF + 'px'); else gx.style.removeProperty('--gx-dhf');
  }
  function clampSplit(id, val, rect) {
    if (id === 'u') return Math.round(Math.max(200, Math.min(rect.width - 280, Math.min(rect.width * 0.65, val))));
    if (id === 'hf') return Math.round(Math.max(160, Math.min(rect.width - 280, Math.min(rect.width * 0.55, val))));
    var minPct = Math.max(18, (110 / Math.max(rect.height, 1)) * 100);
    var maxPct = Math.min(72, 100 - (140 / Math.max(rect.height, 1)) * 100);
    return Math.round(Math.max(minPct, Math.min(maxPct, val)) * 10) / 10;
  }
  var drag = null;
  document.addEventListener('pointerdown', function (ev) {
    var sp = ev.target.closest && ev.target.closest('.gx-split');
    if (!sp || ev.button !== 0) return;
    var id = sp.dataset.split;
    var box = sp.parentElement.getBoundingClientRect();
    drag = { id: id, sp: sp, box: box };
    sp.classList.add('is-drag');
    document.body.style.userSelect = 'none';
    document.body.style.cursor = id === 'h' ? 'row-resize' : 'col-resize';
    try { sp.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    ev.preventDefault();
  });
  document.addEventListener('pointermove', function (ev) {
    if (!drag) return;
    var id = drag.id, r = drag.box;
    if (id === 'u') S.splitU = clampSplit('u', ev.clientX - r.left, r);
    else if (id === 'hf') S.splitHF = clampSplit('hf', ev.clientX - r.left, r);
    else S.splitH = clampSplit('h', ((ev.clientY - r.top) / Math.max(r.height, 1)) * 100, r);
    applySplits();
  });
  function endDrag() {
    if (!drag) return;
    drag.sp.classList.remove('is-drag');
    document.body.style.userSelect = '';
    document.body.style.cursor = '';
    drag = null;
  }
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);
  document.addEventListener('dblclick', function (ev) {
    var sp = ev.target.closest && ev.target.closest('.gx-split');
    if (!sp) return;
    var id = sp.dataset.split;
    if (id === 'u') S.splitU = null;
    else if (id === 'hf') S.splitHF = null;
    else S.splitH = null;
    applySplits(); toast('已复位分栏比例');
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && S.popOpen) { S.popOpen = false; render(); var b = document.querySelector('[data-fk="wtbtn"]'); if (b) b.focus(); return; }
    var sp = ev.target.closest && ev.target.closest('.gx-split');
    if (sp) {
      var sid = sp.dataset.split, r = sp.parentElement.getBoundingClientRect();
      if (sid === 'u' && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
        ev.preventDefault(); S.splitU = clampSplit('u', (S.splitU || SPLIT_DEF.u) + (ev.key === 'ArrowRight' ? 24 : -24), r); applySplits(); return;
      }
      if (sid === 'hf' && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
        ev.preventDefault(); S.splitHF = clampSplit('hf', (S.splitHF || SPLIT_DEF.hf) + (ev.key === 'ArrowRight' ? 24 : -24), r); applySplits(); return;
      }
      if (sid === 'h' && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) {
        ev.preventDefault(); S.splitH = clampSplit('h', (S.splitH || SPLIT_DEF.h) + (ev.key === 'ArrowDown' ? 3 : -3), r); applySplits(); return;
      }
    }
    var row = ev.target.closest && ev.target.closest('.gx-row,.gx-crow');
    if (!row) return;
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); row.click(); return; }
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault(); var all = [].slice.call(row.closest('[role=listbox]').querySelectorAll('.gx-row,.gx-crow')); var n = all[all.indexOf(row) + (ev.key === 'ArrowDown' ? 1 : -1)];
      if (n) { n.click(); var k = n.getAttribute('data-fk'); var re = document.querySelector('[data-fk="' + k.replace(/"/g, '\\"') + '"]'); if (re) re.focus(); }
    }
  });
  mql.addEventListener('change', function () { S.popOpen = false; render(); });
  document.querySelectorAll('.primary-tab').forEach(function (b) { b.addEventListener('click', function () { setPrimary(b.dataset.primaryView); }); });
  document.getElementById('refresh-workspace').addEventListener('click', function () { refresh(true); });
  window.addEventListener('message', function (ev) {
    var m = ev.data || {};
    if (m.type === 'gx-cleanup') {
      var o = wts.find(function (w) { return w.id === S.wtId && !w.current; }) || wts.find(function (w) { return !w.current && !w.prunable && !w.locked; });
      if (!o || !wts.some(function (w) { return !w.current; })) { toast('当前场景没有关联工作树可清理'); return; }
      o.prunable = true; toast('已模拟：「' + o.short + '」被 AI 会话清理。点击顶栏「刷新」触发自动回退。'); render();
    }
  });

  // 主页标签：把 Git 变成第三个一级标签
  if (S.tab === 'uncommitted' && cfg.scenario === 'multi' && q.get('wt') === 'other') { var o2 = wts.find(function (w) { return w.id === DATA.WT.codex.id; }); if (o2) S.wtId = o2.id; }
  if (q.get('pop') === '1') S.popOpen = true;
  document.title = 'PROTOTYPE · Git 视图 · ' + cfg.variant + ' ' + VARIANTS[cfg.variant];
  render();
})();
