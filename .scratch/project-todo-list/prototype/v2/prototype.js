// PROTOTYPE #04 · 所有修改仅保留在本页内存
const $ = id=>document.getElementById(id);
const panel=$('panel'), popup=$('popup'), url=new URL(location.href);
const variant='C';
for(const key of ['width','scenario']){
  $(key).value=url.searchParams.get(key);
  if(!$(key).value) $(key).selectedIndex=0;
}
let projects,project,filter,selected,opened,mode,tab,info;
const current=()=>projects[project];
const rows=()=>current().rows;
const find=id=>rows().find(x=>x.id===id);
const visible=()=>rows().filter(x=>filter===0 || (x.refs.length?2:1)===filter);
const locked=()=>['partial','broken'].includes(current().scene);
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const button=(act,label,cls='',disabled=false,extra='')=>
  '<button type="button" data-act="'+act+'" class="'+cls+'" '+(disabled?'disabled ':'')+extra+'>'+esc(label)+'</button>';
const time=s=>new Date(s).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
function clearView(){
  filter=0;selected=new Set();opened=null;mode=false;tab=3;
}
function reset(){
  project=0;clearView();
  const scene=$('scenario').value;
  projects=[{scene,rows:['missing','empty','broken'].includes(scene)?[]:samples(0).slice(0,scene==='partial'?6:7),quick:''},
    {scene:'mixed',rows:samples(1),quick:''}];
  info='';render();
}
function header(){
  return `<div class="head flex">
    ${['MattSkillsPanel','EDA'].map((p,i)=>button('project:'+i,p,i===project?'active':'','', 'aria-pressed="'+(i===project)+'"')).join('')}
    <span class="push"></span>${button('settings','模板 · 设置 · 技能','flat wide')}${button('settings','⋯','flat',false,'aria-label="项目操作"')}
  </div><div class="tools flex">
    ${button('refresh','↻ 刷新')}
    <nav class="tabs" role="tablist" aria-label="一级视图">${['任务','文档','Git','待办'].map((t,i)=>button('tab:'+i,t,i===tab?'active':'',false,'role="tab" aria-selected="'+(i===tab)+'" tabindex="'+(i===tab?0:-1)+'"')).join('')}</nav>
    <span class="push"></span>${button('more','＋ 需求','wide')}${button('more','Bug','wide danger')}${button('more','更多 ▾')}
  </div>`;
}
function damagedFile(){
  const partial=current().scene==='partial';
  const records=samples(project).map(x=>[
    '## ['+x.id+'] '+x.title,'','Source: '+x.source,'Created: '+x.created,
    'Updated: '+x.updated,...x.refs.map(p=>'Ref: '+p),'','### 备注','',x.note,'','<!-- todo:end -->'
  ].join('\n'));
  const original='# 待办清单\n\n'+records.join('\n\n');
  const raw=partial?original.slice(0,original.lastIndexOf('<!-- todo:end -->')):original.replaceAll('## [','## [无效-');
  const lines=raw.split(/\r\n|\n|\r/);
  const errors=lines.map((line,i)=>partial?i===lines.length-1:line.startsWith('## [无效-'));
  const error='第 '+(errors.indexOf(true)+1)+(partial?' 行缺少结束标记，前 6 条可识别。':' 行起条目 ID 格式异常，无法识别。');
  return {raw,error,original,lines,errors};
}
function recovery(){
  const {lines,errors,error}=damagedFile();
  const source=lines.map((line,i)=>
    `<span data-line="${i+1}" class="${errors[i]?'error-line':''}">${esc(line)}</span>`).join('');
  return '<div class="alert">'+esc(error)+' 结构化写入已暂停。</div>'+
    '<div class="tools flex">'+button('file','打开文件修复')+button('prompt','复制修复提示词')+button('refresh','刷新')+'</div>'+
    '<div class="scroll raw"><b>.scratch/todos.md · Markdown 原文</b><pre tabindex="0">'+source+'</pre></div>';
}
function notice(){
  return current().scene==='conflict'?'<div class="alert">下一次写入时，另一会话将先修改清单。</div>':'';
}
function quick(){
  return `<form class="quick flex" id="add"><input class="grow" aria-label="待办标题" placeholder="记下一件事，回车添加" value="${esc(current().quick)}" required ${locked()?'disabled':''}><button class="primary" ${locked()?'disabled':''}>＋ 添加</button></form>`;
}
function filters(){
  const n=rows().filter(x=>x.refs.length).length;
  return '<div class="tools flex">'+['全部','待处理','已关联'].map((s,i)=>button('filter:'+i,s+' '+[rows().length,rows().length-n,n][i],filter===i?'active':'flat',false,'aria-pressed="'+(filter===i)+'"')).join('')+
    button('mode',mode?'取消讨论':'讨论','push',false,'aria-pressed="'+mode+'" title="选择待办，准备 grill-with-docs 讨论提示词"')+'</div>';
}
function bar(cls=''){
  const hidden=selected.size-visible().filter(x=>selected.has(x.id)).length;
  return `<div class="bar ${cls}"><b>已选 ${selected.size} 条</b>${hidden?'<small>含筛选外 '+hidden+' 条</small>':''}
    ${button('all','全选','flat',!visible().length,'title="全选当前筛选结果"')}${button('clear','清空','flat',!selected.size)}
    ${button('copy','复制讨论提示词','primary push',!selected.size,'title="复制 grill-with-docs 提示词"')}</div>`;
}
function editor(x){
  return `<form class="editor" id="edit">
    <small>${x.id} · ${x.source==='manual'?'手动':'助手'} · 创建 ${time(x.created)} · 更新 ${time(x.updated)}</small>
    <label>标题<input type="text" name="title" required value="${esc(x.title)}"></label>
    <label>备注 · Markdown<textarea name="note" rows="4">${esc(x.note)}</textarea></label>
    ${x.refs.length?'<small>关联票据只读 · 如需调整，请在会话中重新分析</small>'+links(x):''}
    <div class="flex"><button class="primary">保存</button>${button('close','取消')}${button('delete:'+x.id,'删除','danger push')}</div>
  </form>`;
}
function links(x){
  return x.refs.map(p=>button('jump:'+paths.indexOf(p),tickets[p],p===paths[3]?'danger':'link')).join('');
}
function item(x){
  const on=selected.has(x.id), edit=opened?.id===x.id;
  return `<article data-id="${x.id}" class="${on?'chosen':''} ${edit?'reading':mode?'pickable':''}">
    <div class="row">
    ${mode?'<input type="checkbox" data-act="pick:'+x.id+'" aria-label="选择 '+esc(x.title)+'" '+(on?'checked':'')+'>':''}
    <div class="grow"><strong class="title">${esc(x.title)}</strong>
    <div class="meta"><span class="${x.refs.length?'tag':''}">${x.refs.length?'已关联 '+x.refs.length:'待处理'}</span>
    ${x.refs.includes(paths[3])?'<span class="danger">引用失效</span>':''}
    <span>${x.source==='agent'?'助手':'手动'} · ${time(x.updated)}</span></div></div>
    ${edit?'':button('edit:'+x.id,'编辑','flat')}
    </div>
    ${edit?editor(x):'<div class="note">'+esc(x.note||'暂无备注')+'</div>'+links(x)}
  </article>`;
}
function empty(){
  return '<div class="empty">'+(locked()?'请修复 .scratch/todos.md 后刷新':rows().length?'没有符合筛选的待办':current().scene==='missing'?'项目还没有清单。首次添加时创建 .scratch/todos.md。':'还没有待办，写下第一条想法吧。')+'</div>';
}
function VariantC(){
  const groups=[false,true].map(linked=>{
    const group=visible().filter(x=>!!x.refs.length===linked);
    return group.length?'<h3>'+(linked?'已关联':'待处理')+' · '+group.length+'</h3><div class="grid">'+group.map(item).join('')+'</div>':'';
  }).join('');
  return filters()+'<div class="scroll cards">'+(groups||empty())+'</div>'+(mode?bar('floating'):quick());
}
function render(focus){
  const old=$('edit'), draft=old && opened?.id===old.dataset.id ? new FormData(old):null;
  const top=panel.querySelector('.scroll')?.scrollTop||0;
  const width=$('width').value;
  panel.style.setProperty('--width',width+'px');
  url.searchParams.set('variant',variant);
  url.searchParams.set('width',width);
  url.searchParams.set('scenario',$('scenario').value);
  try{history.replaceState(null,'',url)}catch{}
  panel.innerHTML=header()+(tab===3?(locked()?recovery():notice()+VariantC()):
    '<div class="empty">此视图仅作定位演示。'+button('tab:3','返回待办')+'</div>');
  if($('edit')){
    $('edit').dataset.id=opened.id;
    if(draft){
      $('edit').elements.namedItem('title').value=draft.get('title');
      $('edit').elements.namedItem('note').value=draft.get('note');
    }
  }
  const scroll=panel.querySelector('.scroll');

  const firstError=scroll?.querySelector('.error-line');
  if(firstError)scroll.scrollTop=firstError.offsetTop-scroll.clientHeight/3;
  else if(scroll)scroll.scrollTop=top;
  $('report').textContent=[info, current().rows.length+' 条', '选中 '+selected.size,opened?'查看 '+opened.id:'',locked()?'只读':''].filter(Boolean).join(' · ');
  const target=focus==='title'?$('edit')?.querySelector('input'):focus==='quick'?$('add')?.querySelector('input'):
    panel.querySelector('[data-act="'+focus+'"]');
  target?.focus();
}
function modal(title,body,actions=[]){
  popup.innerHTML='<h3>'+esc(title)+'</h3>'+body+'<div class="flex">'+button('dismiss','关闭')+actions.map(([key,label,cls])=>button(key,label,cls)).join('')+'</div>';
  popup.showModal();
}
function message(title,body){modal(title,'<p class="note">'+esc(body)+'</p>')}
function copyPrompt(){
  const data=rows().filter(x=>selected.has(x.id)).map(x=>[
    '## ['+x.id+'] '+x.title,x.note,...x.refs.map(p=>'Ref: '+p)
  ].filter(Boolean).join('\n')).join('\n\n');
  const prompt='/grill-with-docs\n请结合项目文档与我逐项讨论需求。\n\n以下材料可纠正、合并、拆分、调整范围或暂不采纳。讨论须有票面承载结论。建票成功并核实后，按授权将实际承接结论的票据关联回对应来源待办。\n\n'+data;
  modal(current().scene==='fail'?'复制失败 · 请手动复制':'已模拟复制 '+selected.size+' 条 · 保留选择',
    '<p>newSpec 示例 + 待办片段 + 清单原序。未写入剪贴板。</p><textarea aria-label="提示词全文" readonly rows="12">'+esc(prompt)+'</textarea>',[['select','全选文本','primary']]);
}
function write(intent){
  if(locked())return;
  const state=current();
  if(state.scene==='conflict'){
    state.scene='mixed';
    const other=find(intent.id)||rows()[0];
    other.note+='\n另一会话补充：请保留原有操作。';
    other.updated=new Date().toISOString();
    render();
    modal('清单已被其他会话修改 · 本次未保存',
      '<p>已重新读取。请核对最新内容，关闭后可继续编辑草稿。</p><b>最新 · '+esc(other.title)+'</b><div class="note">'+esc(other.note)+'</div><b>你的操作</b><p class="note">'+esc(intent.remove?'删除 '+other.title:[intent.title,intent.note,...(intent.refs||[])].join('\n'))+'</p>',
      [['retry',intent.remove?'核对后重新确认删除':'已核对，重试保存','primary']]);
    popup.pending=intent;
    return;
  }
  const now=new Date().toISOString();
  if(intent.remove){
    state.rows=rows().filter(x=>x.id!==intent.id);
    selected.delete(intent.id);info='已删除';
  }else if(intent.id){
    Object.assign(find(intent.id),intent,{updated:now});info='已保存，保留选择';
  }else{
    let id;
    do{id=Array.from(crypto.getRandomValues(new Uint8Array(6)),b=>b.toString(16).padStart(2,'0')).join('')}while(find(id));
    rows().push({id,title:intent.title,note:'',refs:[],created:now,updated:now,source:'manual'});
    state.quick='';filter=0;info='已添加到清单末尾';
    if(['missing','empty'].includes(state.scene))state.scene='mixed';
  }
  opened=null;render(intent.id?'edit:'+intent.id:'quick');
  if(!intent.id)panel.querySelector('.grid article:last-child')?.scrollIntoView({block:'nearest'});
}
function confirmDelete(id){
  modal('删除这条待办？','<p>'+esc(find(id).title)+'</p><p>将移除整条记录，关联的票据仍保留。此操作无法撤销。</p>',[['remove:'+id,'确认删除','danger']]);
}
function allowDiscard(){
  const form=$('edit');
  if(!form)return true;
  const x=find(form.dataset.id), data=new FormData(form);
  return (x.title===data.get('title') && x.note===data.get('note')) || confirm('放弃未保存的编辑？');
}
panel.oninput=e=>{if(e.target.form?.id==='add')current().quick=e.target.value};
panel.onsubmit=e=>{
  e.preventDefault();
  const input=e.target.querySelector('input'), title=input.value.trim();
  if(!title){input.focus();$('report').textContent='标题不能为空';return}
  const data=new FormData(e.target);
  if(e.target.id==='add'&&!allowDiscard())return;
  write(e.target.id==='add'?{title}:{id:opened.id,title,note:data.get('note')});
};
popup.onclick=e=>{
  const act=e.target.dataset.act;
  if(!act)return;
  if(act==='select'){popup.querySelector('textarea').select();return}
  if(act==='example'){popup.querySelector('textarea').value=damagedFile().original;return}
  if(act==='saveFile'||act==='session'){
    current().external=act==='session'?damagedFile().original:popup.querySelector('textarea').value;
    $('report').textContent='已模拟外部保存，请点击刷新';
  }
  popup.close();
  if(act.startsWith('remove:'))write({id:act.split(':')[1],remove:true});
  if(act==='retry'){
    const pending=popup.pending;
    if(pending.remove)confirmDelete(pending.id);else write(pending);
  }
};
panel.onclick=e=>{
  const card=e.target.closest('article.pickable');
  const key=e.target.dataset.act || (mode && card && !e.target.closest('button,input,textarea,form')?'pick:'+card.dataset.id:'');
  if(!key)return;
  const [act,id]=key.split(':');
  if(['project','tab','refresh','filter','mode','open','edit','close'].includes(act)&&!allowDiscard())return;
  let focus=key;
  info='';
  switch(act){
    case 'project':
      if(project===+id)return;
      project=+id;clearView();info='已切换项目，清空选择';break;
    case 'tab':tab=+id;opened=null;break;
    case 'file':
      return modal('模拟外部编辑器 · .scratch/todos.md',
        '<p>演示仅识别恢复为原始样本。可手动修复或填入修复示例，然后返回面板刷新。</p><textarea aria-label="原文件" rows="12">'+esc(current().external??damagedFile().raw)+'</textarea>',
        [['example','填入修复示例'],['saveFile','模拟保存','primary']]);
    case 'prompt':
      return modal('已模拟复制 · 请在项目会话中使用',
        '<textarea aria-label="修复提示词" readonly rows="7">'+esc('请检查当前项目 .scratch/todos.md。'+damagedFile().error+' 请先分析并说明修复方案，确认后仅修复结构，保留条目内容与关联，修复后重新读取核对。')+'</textarea>',
        [['select','全选文本','primary'],['session','模拟会话已修复']]);
    case 'refresh':{
      if(locked()&&current().external===damagedFile().original){
        current().scene='mixed';current().rows=samples(project);
      }
      selected=new Set([...selected].filter(find));opened=null;
      info=locked()?'仍有结构异常，请核对修复示例':'已刷新，按 ID 保留仍存在的选择';focus='refresh';break;
    }
    case 'filter':filter=+id;opened=null;break;
    case 'mode':mode=!mode;if(!mode)selected.clear();opened=null;break;
    case 'pick':if(selected.has(id))selected.delete(id);else selected.add(id);break;
    case 'all':visible().forEach(x=>selected.add(x.id));focus='copy';break;
    case 'clear':selected.clear();focus='all';break;
    case 'edit':opened={id,edit:true};focus='title';break;
    case 'close':focus='edit:'+opened.id;opened=null;break;
    case 'jump':return message(+id===3?'目标不可用 · 已保留引用':'模拟跳转 · '+tickets[paths[id]],paths[id]);
    case 'delete':return confirmDelete(id);
    case 'copy':return copyPrompt();
    case 'settings':return message('项目操作','提示词模板 · 设置 · 技能');
    case 'more':return message('快捷操作','新增需求 · 新增 Bug · 交接 · 沉淀 · 建议盘点 · 体检');
  }
  render(focus);
};
$('width').onchange=()=>render();
$('scenario').onchange=$('reset').onclick=reset;
document.addEventListener('keydown',e=>{
  if(popup.open||e.altKey||e.ctrlKey||e.metaKey)return;
  if(e.key==='Escape'&&opened){if(!allowDiscard())return;const id=opened.id;opened=null;render('edit:'+id);return}
  if(e.target.matches('input,textarea,select')||e.target.isContentEditable)return;
  const delta={ArrowLeft:-1,ArrowRight:1}[e.key];
  if(!delta)return;
  if(!e.target.matches('[role=tab]'))return;
  e.preventDefault();
  panel.querySelector('[data-act="tab:'+((tab+delta+4)%4)+'"]').click();

});
reset();
