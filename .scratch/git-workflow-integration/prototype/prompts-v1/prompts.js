// PROTOTYPE #04 v3 · 原型 A 修订：文件行内两个图标动作，未提交工具栏四个按钮；提交类模板只请求提交并允许分批。状态和模板仅在当前页面内有效。
function setupFixtures(data, q) {
  const demo = q.get('scenario');
  const { SCN, WT } = data;
  const base = SCN.multi.status[WT.main.id];
  const names = ['staged:styles','unstaged:client','unstaged:styles','untracked:todo','unstaged:longpath'];
  let files = base.filter(x => names.includes(x.diff));
  if (demo === 'unstaged') files = files.filter(x => x.group !== 'staged').map(x=>({...x,peer:null}));
  if (demo === 'conflict') files.unshift(base[0]);
  if (demo === 'truncated') files.unshift(base.find(x=>x.diff==='big'));
  if (demo === 'unborn') SCN.unborn.status[WT.main.id] = files.filter(x=>x.group==='untracked');
  SCN.dirty = {...SCN.multi, worktrees:[WT.main, WT.codex], scope:'packages/panel',
    op:demo==='conflict'?'MERGE':null, ahead:0, behind:0,
    status:{[WT.main.id]:files, [WT.codex.id]:SCN.multi.status[WT.codex.id]}};
}

function createPrompts({S, scn, cfg, curWt, entries, selEntry, selCommit, filesOfCommit, isNarrow, render, esc, q}) {
  const $ = sel => document.querySelector(sel);
  const demo = q.get('scenario'), {main, codex} = GX_DATA.WT;
  let variant = q.get('variant') || 'A', clip = q.get('clip') || 'mock';
  let menu = false, preview = null, result = null, refreshed = false, busy = false;
  let info = '', lastWt = '', generation = 0;
  if (demo === 'history') S.tab = 'history';
  if (['linked','missing','fallback'].includes(demo)) S.wtId = codex.id;
  function prepare() {
    if (demo !== 'missing') return;
    scn.repoState = S.wtId===codex.id ? 'subdir-missing' : 'ready';
    scn.status[codex.id] = [];
    if(S.wtId===codex.id) S.tab='uncommitted';
  }
  prepare();
  const first = entries()[0];
  if(first) S.sel = {group:first.group, path:first.path};
  const project = main.path + (scn.scope ? '/'+scn.scope : '');
  $('.project-tab-name').title = project;
  $('.project-tab-name-text').textContent = scn.scope || main.short;
  const groups = {staged:'已暂存',unstaged:'未暂存',untracked:'未跟踪',unmerged:'合并冲突'};
  const labels = {review:'审查当前改动',summary:'总结当前改动',message:'提交',commit:'审查指定提交'};
  const defaults = {
    review:'请审查下面的改动，按严重程度列出有依据的问题、影响及文件位置。没有发现问题时说明剩余风险。',
    summary:'请按目的总结下面的改动，列出用户可见的变化、涉及的模块和待确认事项。',
    message:'请提交下面范围内的改动。如果包含多个独立主题，可以分成多批提交。',
    commit:'请审查下面指定提交在项目内的全部变更，按严重程度列出问题、证据和文件位置。不要混入工作区改动。'
  };
  const fenceRead = '执行时只读取上述范围的实际内容。若目标失效或范围为空，请说明并停止，不得扩大范围。只读，不修改文件、不提交、不推送、不建票。';
  const fenceCommit = '执行时只处理上述范围内的改动。若目标失效或范围为空，请说明并停止，不得扩大范围。不推送、不改动范围外内容、不建票。';
  const fenceFor = key => key==='message' ? fenceCommit : fenceRead;
  const templates = {...defaults};
  const historyMode = () => S.tab==='history' && !isNarrow();
  const target = () => curWt() ? curWt().path + (scn.scope ? '/'+scn.scope : '') : '';
  const pathError = () => scn.repoState==='subdir-missing' ? '对应子目录缺失，已停止' : !curWt() ? 'Git 不可用' : '';
  const displayTarget = () => `<div class="gp-target">${project!==target() ? `<span>当前项目　${esc(project)}</span>` : ''}
    <b>${pathError()?'目标不可用':'执行目录'}　${esc(target()||'—')}</b></div>`;
  function action(id) {
    const fileOnly = id.startsWith('file-');
    const messageAll = id === 'message-all', messageStaged = id === 'message-staged';
    const key = fileOnly ? id.slice(5) : (messageAll || messageStaged ? 'message' : id);
    const file = selEntry(), commit = selCommit();
    const conflict = entries().some(f=>f.group==='unmerged');
    const staged = entries().some(f=>f.group==='staged');
    let error = pathError(), scope = '全部未提交改动（含已暂存、未暂存、未跟踪和合并冲突）';
    let name = labels[key], detail = '全部未提交', extra = '';
    if (key==='commit') {
      if(isNarrow()) error ||= '请在宽屏历史中选择提交';
      else if (!historyMode() || !commit) error ||= scn.noCommits?'尚无首次提交':'请先在历史中选择提交';
      else if (!filesOfCommit(commit).length) error ||= '该提交在项目内没有变更';
      scope = '仅限指定提交在此目录内的全部变更，排除工作区改动';
      detail = commit ? commit.hash.slice(0,7)+' · 整次提交' : '未选提交';
      if(commit) extra = '\n完整 SHA：'+commit.hash;
    } else if (fileOnly) {
      name = key==='review'?'审查此文件':'总结此文件';
      if(!file || historyMode()) error ||= '请先在未提交清单中选择文件';
      detail = file ? groups[file.group]+' · '+file.path : '未选文件';
      scope = file ? '仅限下列文件的'+groups[file.group]+'部分' : '';
      if(file) extra = '\n相对路径：'+file.path+(file.orig?'\n原路径：'+file.orig:'');
    } else if (messageAll) {
      name = '提交';
      if(conflict) error ||= '有未解决的冲突，无法提交';
      detail = '全部未提交';
      scope = '全部未提交改动（含已暂存、未暂存及未跟踪）';
    } else if (messageStaged) {
      name = '提交已暂存';
      if(conflict) error ||= '有未解决的冲突，无法提交';
      else if(!staged) error ||= entries().length ? '没有已暂存改动' : '没有未提交改动';
      detail = '仅已暂存';
      scope = '仅此目录内已暂存的部分（不含未暂存和未跟踪）';
    } else if (key==='message') {
      if(conflict) error ||= '有未解决的冲突，无法提交';
      detail = staged?'仅已暂存':'未暂存 + 未跟踪';
      scope = staged?'仅此目录内已暂存的部分':'此目录内全部未暂存及未跟踪改动';
    }
    if (key!=='commit' && !entries().length) error ||= '没有未提交改动';
    const warn = conflict && ['review','summary'].includes(key) && (!fileOnly || file?.group==='unmerged');
    const context = `执行目录：${target()}\n范围：${scope}${extra}${warn?'\n存在合并冲突，请重点关注冲突内容。':''}`;
    const text = error ? '' : templates[key]+'\n\n'+context+'\n'+fenceFor(key);
    return {id,key,name,detail,error,text};
  }
  const actions = () => historyMode()?['commit']:['review','summary','message','file-review','file-summary'];
  const btn = (cmd,label,cls='',error='') => `<button type="button" class="gx-b gx-act gp-btn ${cls}" data-gp="${cmd}" ${error?'disabled title="'+esc(error)+'"':''}>${label}</button>`;
  const copyButton = (id, short) => {
    const a = action(id);
    return btn('copy:'+id, short || a.name, '', a.error || (busy?'复制中':''));
  };
  const icons = {
    review:'<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="7" cy="7" r="4.2"/><path d="m10.2 10.2 3 3"/><path d="m5.2 7.2 1.2 1.2 2.2-2.5"/></svg>',
    summary:'<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M3 4h10M3 8h10M3 12h7"/><circle cx="12.2" cy="12" r=".7"/></svg>'
  };
  const iconButton = id => {
    const a = action(id), error = a.error || (busy?'复制中':'');
    return `<button type="button" class="gx-b gx-act gx-sm gp-icon-btn" data-gp="copy:${id}" aria-label="${esc(a.name)}" ${error?'disabled ':''}title="${esc(error || a.name+' · '+a.detail)}">${icons[id.slice(5)]}</button>`;
  };
  const dialog = document.createElement('dialog');
  dialog.className = 'gp-dialog';
  document.body.append(dialog);
  function show(title, content) {
    dialog.innerHTML = `<header><strong>${title}</strong>${btn('close','关闭')}</header>${content}`;
    if(!dialog.open) dialog.showModal();
  }
  function inspect() {
    if(!result) return;
    show(esc(result.note),`<p>${esc(result.route)}</p><textarea readonly rows="11" aria-label="提示词全文">${esc(result.text)}</textarea>
      <p>可在下方粘贴核对，原型不会读取系统剪贴板。</p><textarea rows="3" placeholder="在此粘贴进行逐字比对" aria-label="粘贴核对"></textarea><p role="status"></p>`);
    const original = dialog.querySelector('[readonly]');
    original.focus(); original.select();
    dialog.querySelector('textarea:last-of-type').oninput = e=>{
      dialog.querySelector('[role=status]').textContent = !e.target.value?'':e.target.value===original.value?'内容一致':'内容不同，请检查目录、范围和正文。';
    };
  }
  async function copy(a) {
    if (busy || a.error || !a.text) return;
    const token = generation, mode = clip, host = cfg.host;
    const route = mode==='real' ? '原型页面 → 浏览器剪贴板' : ({
      browser:'浏览器 → Web 剪贴板',vscode:'VS Code → Web 剪贴板',
      codex:'Codex → panel_write_clipboard',
      antigravity:mode==='fail'?'Antigravity → Web 剪贴板 → 本地系统兜底':'Antigravity → Web 剪贴板'
    })[host];
    busy = true;
    let reason = '';
    try {
      if(mode==='real') {
        if (!navigator.clipboard?.writeText) throw Error('浏览器未提供剪贴板接口');
        await navigator.clipboard.writeText(a.text);
      } else if(mode==='fail') reason = host==='antigravity'?'浏览器和本地系统兜底均失败':'写入被拒绝';
    } catch(e){ reason = e.message || '写入失败'; }
    busy = false;
    if(token!==generation || (reason && action(a.id).text!==a.text)) return;
    const manual = mode==='fail' && host==='codex';
    const outcome = reason ? '复制失败 · '+reason+(manual?'，请手动复制':'') : '已复制';
    result = {id:a.id,text:a.text,route,failed:!!reason,note:(mode==='real'?'':'模拟')+outcome+' · '+a.name+' / '+a.detail};
    menu=false; info=''; render();
    if(manual) inspect();
  }

  function VariantA(bar) {
    if(historyMode()){
      ($('.gx-csum')||bar).insertAdjacentHTML('beforeend',copyButton('commit','复制审查提示词'));
      return;
    }
    bar.insertAdjacentHTML('beforeend',`<div class="gp-group gp-a-actions"><b>复制提示词</b>${copyButton('review','审查全部')}${copyButton('summary','总结全部')}${copyButton('message-all','提交')}${copyButton('message-staged','提交已暂存')}</div>`);
    const row = $('.gx-row.is-sel');
    if(row && selEntry()){
      row.classList.add('gp-row-has-icons');
      row.insertAdjacentHTML('beforeend',`<span class="gp-rowacts" role="group" aria-label="当前文件的提示词">${iconButton('file-review')}${iconButton('file-summary')}</span>`);
    }
  }
  function VariantB(bar) {
    bar.insertAdjacentHTML('beforeend',btn('toggle',menu?'收起菜单 ▴':'Git 提示词 ▾','gp-green'));
    if(!menu) return;
    const items = actions().map(id=>{
      const a = action(id);
      return btn('copy:'+id,`<b>${a.name}</b><span>${esc(a.error||a.detail)}</span>`,'gp-item',a.error);
    }).join('');
    bar.insertAdjacentHTML('beforeend',`<section class="gp-menu"><div class="gp-group"><b>选择即复制</b>${btn('edit','配置模板')}</div>${items}</section>`);
  }
  function VariantC(bar) {
    const ids = actions();
    bar.insertAdjacentHTML('beforeend',`<label>提示词　<select id="gp-choose" aria-label="预览动作">
      <option value="">选择动作…</option>${ids.map(id=>{
        const a = action(id);
        return `<option value="${id}" ${preview?.id===id?'selected':''} ${a.error?'disabled':''}>${a.name}${a.error?' · '+esc(a.error):''}</option>`;
      }).join('')}</select></label>`);
    if(!preview) return;
    bar.insertAdjacentHTML('afterend',`<section class="gp-preview">
      <div class="gp-group"><b>${preview.name} · ${esc(preview.detail)}</b>${btn('edit','编辑模板') }${btn('cancel','取消') }${btn('confirm','复制提示词','gp-green',busy?'复制中':'')}</div>
      <pre tabindex="0">${esc(preview.text)}</pre></section>`);
  }
  function invalidate(message) {
    generation++; preview=null; menu=false; result=null; info=message;
    if(dialog.open) dialog.close();
  }
  function mount() {
    const bar = $('.gx-d-bar');
    if(!bar) return;
    if(lastWt && lastWt!==S.wtId) invalidate('观测目标已改变，原操作已停止。请重新选择动作。');
    lastWt=S.wtId;
    if(preview && (!actions().includes(preview.id) || action(preview.id).text!==preview.text)){
      preview=null; info='原预览已失效，请重新选择动作。';
    }
    if(result?.failed && result.text!==action(result.id).text) result=null;
    bar.insertAdjacentHTML('afterend',`<div class="gp-bar">${displayTarget()}</div>`);
    const area = $('.gp-bar');
    ({A:VariantA,B:VariantB,C:VariantC})[variant](area);
    const notes = [];
    if(pathError()) notes.push(pathError());
    else if(historyMode()){
      const a = action('commit');
      notes.push(a.error || '审查整次提交 · '+selCommit().hash);
    }else {
      const a = action('message');
      if(a.error) notes.push(a.error);
      if(isNarrow()) notes.push('审查指定提交请切至宽屏的「历史」。');
      if(demo==='truncated') notes.push('展示已截断，复制仍按完整范围定位。');
    }
    if(!refreshed && demo==='stale') notes.push('模拟外部已取消暂存，当前仍按上次加载生成。点顶栏刷新查看新范围。');
    if(!refreshed && demo==='vanish') notes.push('点顶栏刷新，模拟选中的文件或提交消失。');
    if(!refreshed && demo==='fallback') notes.push('点顶栏刷新，模拟关联工作树失效并回退。');
    if(info) notes.push(info);
    if(notes.length) area.insertAdjacentHTML('beforeend',`<div class="gp-note">${esc(notes.join('　'))}</div>`);
    if(result) area.insertAdjacentHTML('beforeend',`<div class="gp-result ${result.failed?'gp-failed':''}" role="status"><span>${esc(result.note)}</span>${btn('inspect',result.failed?'查看原文':'核对全文') }${btn('dismiss','关闭')}</div>`);
  }
  function refresh(){
    if(refreshed || S.primary!=='git') return;
    refreshed=true;
    if(demo==='fallback' && S.wtId===codex.id) curWt().prunable=true;
    if(demo==='stale' && S.wtId===main.id) {
      scn.status[S.wtId]=entries().filter(x=>x.group!=='staged').map(x=>({...x,peer:null}));
      if(S.sel && !selEntry()){ S.sel=null; S.noAutoFile=true; }
      info='已刷新，暂存区为空。请按新范围重新复制提交提示词。';
    }
    if(demo==='vanish'){
      if(historyMode() && S.hSel){
        GX_DATA.commits=GX_DATA.commits.filter(c=>c.hash!==S.hSel);
        S.hSel=null; S.hFile=null; S.noAutoCommit=true;
      }else if(!historyMode() && S.sel){
        const removed=selEntry();
        scn.status[S.wtId]=entries().filter(x=>x!==removed).map(x=>x.path===removed?.path?{...x,peer:null}:x);
        S.sel=null; S.noAutoFile=true;
      }
      info='选择已从刷新结果中消失，已清空选择。';
    }
  }
  function editor(key='review') {
    const sample = {
      review:'执行目录：D:/work/app\n范围：全部未提交改动',
      summary:'执行目录：D:/work/app\n范围：仅限下列文件的未暂存部分\n相对路径：src/main.ts',
      message:'执行目录：D:/work/app\n范围：仅此目录内已暂存的部分',
      commit:'执行目录：D:/work/app\n范围：指定提交在此目录内的全部变更\n完整 SHA：'+GX_DATA.commits[0].hash
    };
    show('提示词模板 · Git',`<div class="gp-group">${Object.keys(labels).map(k=>btn('template:'+k,labels[k],k===key?'gp-green':'')).join('')}</div>
      <p>可编辑任务要求。执行目录、范围、适用的相对路径或完整 SHA 及固定边界由面板追加；提交类提示词允许按独立主题分成多批提交。</p>
      <textarea aria-label="模板正文" rows="4">${esc(templates[key])}</textarea>
      <div class="gp-group">${btn('default','恢复默认草稿') }${btn('sample','预览示例') }${btn('save','保存到本次演示','gp-green','请先预览')}</div>
      <p role="status">示例数据仅用于预览。切换场景或重载后恢复默认。</p><pre hidden></pre>`);
    const input=dialog.querySelector('textarea'), output=dialog.querySelector('pre');
    const status=dialog.querySelector('[role=status]'), save=dialog.querySelector('[data-gp=save]');
    input.oninput=()=>{save.disabled=true;output.hidden=true;status.textContent='请先预览新草稿。'};
    dialog.querySelector('[data-gp=default]').onclick=()=>{input.value=defaults[key];input.oninput()};
    dialog.querySelector('[data-gp=sample]').onclick=()=>{
      if(!input.value.trim()){status.textContent='正文不能为空。';return}
      output.textContent=input.value.trim()+'\n\n'+sample[key]+'\n'+fenceFor(key);
      output.hidden=false;save.disabled=false;save.title='';status.textContent='示例展开结果';
    };
    save.onclick=()=>{
      templates[key]=input.value.trim();dialog.close();info='已在本次演示中保存。';render();
    };
    dialog.dataset.editKey=key;
  }
  dialog.addEventListener('close',()=>{delete dialog.dataset.editKey});
  $('[aria-label="提示词模板"]').addEventListener('click',()=>editor(preview?.key));
  document.addEventListener('click',e=>{
    const el=e.target.closest('[data-gp]');
    if(!el){
      if(menu && !e.target.closest('.gp-menu')){menu=false;$('.gp-menu')?.remove();const toggle=$('[data-gp=toggle]');if(toggle)toggle.textContent='Git 提示词 ▾'}
      return;
    }
    const [cmd,id]=el.dataset.gp.split(':');
    if(['default','sample','save'].includes(cmd)) return;
    e.stopPropagation();
    if(cmd==='copy') return copy(action(id));
    if(cmd==='confirm' && preview) return copy(preview);
    if(cmd==='close') return dialog.close();
    if(cmd==='edit') return editor(preview?.key);
    if(cmd==='template'){
      if(dialog.querySelector('textarea').value!==templates[dialog.dataset.editKey] && !confirm('放弃未保存的草稿？'))return;
      return editor(id);
    }
    if(cmd==='inspect') return inspect();
    if(cmd==='toggle') menu=!menu;
    else if(cmd==='cancel') preview=null;
    else if(cmd==='dismiss') result=null;
    else return;
    render();
  },true);
  document.addEventListener('change',e=>{
    if(e.target.id!=='gp-choose')return;
    preview=e.target.value?action(e.target.value):null; info=''; result=null; render();
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && menu && !dialog.open){menu=false;render();$('[data-gp=toggle]')?.focus()}
    if(e.defaultPrevented || e.target.closest('input,textarea,select,[contenteditable],.gx-split') || e.ctrlKey || e.altKey || e.metaKey || dialog.open)return;
    if(['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();parent.postMessage({type:'cycle',dir:e.key==='ArrowLeft'?-1:1},'*');
    }
  });
  window.addEventListener('message',e=>{
    if(e.source!==parent || e.data?.type!=='options')return;
    const o=e.data;
    if(!['A','B','C'].includes(o.variant))return;
    if(variant!==o.variant){preview=null;menu=false;info=''}
    variant=o.variant;clip=o.clip;cfg.host=o.host;render();
  });
  return {prepare,mount,refresh,leave:()=>invalidate('')};
}
