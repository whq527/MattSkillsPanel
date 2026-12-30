// PROTOTYPE #04 · 所有修改仅保留在本页内存
const $ = id=>document.getElementById(id);
const panel=$('panel'), popup=$('popup'), url=new URL(location.href);
const variants={A:'轻量清单',B:'主从工作区',C:'随手记'};
let variant=Object.hasOwn(variants,url.searchParams.get('variant'))?url.searchParams.get('variant'):'A';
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
  projects=[{scene,rows:['missing','empty','broken'].includes(scene)?[]:samples(0),quick:''},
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
function notice(){
  const msg={
    partial:'第 24 行缺少结束标记。仅显示可识别条目，整份清单暂停写入。',
    broken:'第 3 行无法识别条目边界。清单暂停写入，原文件保留。',
    conflict:'演示已准备好。下一次写入时，另一会话将先修改清单。'
  }[current().scene];
  return msg?'<div class="alert">'+msg+(locked()?button('repair','模拟外部修复后刷新'):'')+'</div>':'';
}
function quick(){
  return `<form class="quick flex" id="add"><input class="grow" aria-label="待办标题" placeholder="记下一件事，回车添加" value="${esc(current().quick)}" required ${locked()?'disabled':''}><button class="primary" ${locked()?'disabled':''}>＋ 添加</button></form>`;
}
function filters(){
  const n=rows().filter(x=>x.refs.length).length;
  return '<div class="tools flex">'+['全部','待处理','已关联'].map((s,i)=>button('filter:'+i,s+' '+[rows().length,rows().length-n,n][i],filter===i?'active':'flat',false,'aria-pressed="'+(filter===i)+'"')).join('')+
    (variant==='C'?button('mode',mode?'退出选择':'多选','push'):'')+'</div>';
}
function bar(cls=''){
  const hidden=selected.size-visible().filter(x=>selected.has(x.id)).length;
  return `<div class="bar ${cls}"><b>已选 ${selected.size}</b>${hidden?'<small>含筛选外 '+hidden+' 条</small>':''}
    ${button('all','全选当前','flat',!visible().length)}${button('clear','清空','flat',!selected.size)}
    ${button('copy','带入 grill-with-docs · 复制提示词','primary push',!selected.size)}</div>`;
}
function editor(x){
  return `<form class="editor" id="edit">
    <small>${x.id} · ${x.source==='manual'?'手动':'助手'} · 创建 ${time(x.created)} · 更新 ${time(x.updated)}</small>
    <label>标题<input type="text" name="title" required value="${esc(x.title)}"></label>
    <label>备注 · Markdown<textarea name="note" rows="4">${esc(x.note)}</textarea></label>
    <b>关联票据</b>${paths.map((p,i)=>`<div class="flex"><label><input type="checkbox" name="ref" value="${p}" ${x.refs.includes(p)?'checked':''} ${i===3&&!x.refs.includes(p)?'disabled':''}>${tickets[p]}</label>${button('jump:'+i,'查看','link')}</div>`).join('')}
    <div class="flex"><button class="primary">保存</button>${button('close','取消')}${button('delete:'+x.id,'删除','danger push')}</div>
  </form>`;
}
function details(x){
  return `<div class="note">${esc(x.note||'暂无备注')}</div>${x.refs.map(p=>button('jump:'+paths.indexOf(p),tickets[p],p===paths[3]?'danger':'link')).join('')}`;
}
function item(x){
  const on=selected.has(x.id), open=opened?.id===x.id;
  const check=variant!=='C'||mode;
  const action=variant==='C'&&mode?'pick':'open';
  return `<article class="${on?'chosen':''} ${open?'reading':''}">
    <div class="row">
    ${check?'<input type="checkbox" data-act="pick:'+x.id+'" aria-label="选择 '+esc(x.title)+'" '+(on?'checked':'')+'>':''}
    <div class="grow">${button(action+':'+x.id,x.title,'title',false,'aria-expanded="'+open+'"')}
    <div class="meta"><span class="${x.refs.length?'tag':''}">${x.refs.length?'已关联 '+x.refs.length:'待处理'}</span>
    ${x.refs.includes(paths[3])?'<span class="danger">引用失效</span>':''}
    <span>${x.source==='agent'?'助手':'手动'} · ${time(x.updated)}</span>
    ${variant==='A'&&x.note?button('open:'+x.id,open?'收起 ▴':'备注 ▾','flat'):''}</div></div>
    ${variant!=='B'&&!locked()&&!open?button('edit:'+x.id,'编辑','flat'):''}
    </div>
    ${variant==='B'?'':open&&opened.edit?editor(x):open||variant==='C'?details(x)+(open?button('close','收起')+(locked()?'':button('edit:'+x.id,'编辑')):''):''}
  </article>`;
}
function empty(){
  return '<div class="empty">'+(locked()?'请修复 .scratch/todos.md 后刷新':rows().length?'没有符合筛选的待办':current().scene==='missing'?'项目还没有清单。首次添加时创建 .scratch/todos.md。':'还没有待办，写下第一条想法吧。')+'</div>';
}
function list(){return visible().map(item).join('')||empty()}
function VariantA(){return quick()+filters()+'<div class="scroll">'+list()+'</div>'+bar()}
function VariantB(){
  const x=find(opened?.id);
  return filters()+bar()+'<div class="split"><div class="scroll">'+quick()+list()+'</div><aside>'+
    (x?button('close','← 返回列表','flat')+(locked()?'<article>'+esc(x.title)+details(x)+'</article>':editor(x)):'<div class="empty wide">选择左侧条目，查看备注和关联票据</div>')+'</aside></div>';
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
  $('version').textContent=variant+' · '+variants[variant];
  panel.innerHTML=header()+(tab===3?notice()+({A:VariantA,B:VariantB,C:VariantC}[variant])():
    '<div class="empty">此视图仅作定位演示。'+button('tab:3','返回待办')+'</div>');
  if($('edit')){
    $('edit').dataset.id=opened.id;
    if(draft){
      $('edit').elements.namedItem('title').value=draft.get('title');
      $('edit').elements.namedItem('note').value=draft.get('note');
      for(const box of $('edit').querySelectorAll('[name=ref]')) box.checked=draft.getAll('ref').includes(box.value);
    }
  }
  const scroll=panel.querySelector('.scroll');
  syncDrawer();
  if(scroll)scroll.scrollTop=top;
  $('report').textContent=[info, current().rows.length+' 条', '选中 '+selected.size,opened?'查看 '+opened.id:'',locked()?'只读':''].filter(Boolean).join(' · ');
  const target=focus==='title'?$('edit')?.querySelector('input'):focus==='quick'?$('add')?.querySelector('input'):
    panel.querySelector('[data-act="'+focus+'"]');
  target?.focus();
}
function syncDrawer(){
  const aside=panel.querySelector('aside');
  if(!aside)return;
  const narrow=panel.clientWidth<=600;
  aside.hidden=narrow&&!opened;
  for(const node of panel.querySelectorAll('.head,.tools,.bar,.alert,.scroll'))node.inert=narrow&&!!opened;
}
new ResizeObserver(syncDrawer).observe(panel);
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
  opened=null;render(intent.id?'open:'+intent.id:'quick');
  if(!intent.id)panel.querySelector('.scroll').scrollTop=panel.querySelector('.scroll').scrollHeight;
}
function confirmDelete(id){
  modal('删除这条待办？','<p>'+esc(find(id).title)+'</p><p>将移除整条记录，关联的票据仍保留。此操作无法撤销。</p>',[['remove:'+id,'确认删除','danger']]);
}
function allowDiscard(){
  const form=$('edit');
  if(!form)return true;
  const x=find(form.dataset.id), data=new FormData(form);
  return (x.title===data.get('title') && x.note===data.get('note') &&
    x.refs.join()===data.getAll('ref').join()) || confirm('放弃未保存的编辑？');
}
panel.oninput=e=>{if(e.target.form?.id==='add')current().quick=e.target.value};
panel.onsubmit=e=>{
  e.preventDefault();
  const input=e.target.querySelector('input'), title=input.value.trim();
  if(!title){input.focus();$('report').textContent='标题不能为空';return}
  const data=new FormData(e.target);
  if(e.target.id==='add'&&!allowDiscard())return;
  write(e.target.id==='add'?{title}:{id:opened.id,title,note:data.get('note'),refs:data.getAll('ref')});
};
popup.onclick=e=>{
  const act=e.target.dataset.act;
  if(!act)return;
  if(act==='select'){popup.querySelector('textarea').select();return}
  popup.close();
  if(act.startsWith('remove:'))write({id:act.split(':')[1],remove:true});
  if(act==='retry'){
    const pending=popup.pending;
    if(pending.remove)confirmDelete(pending.id);else write(pending);
  }
};
panel.onclick=e=>{
  const key=e.target.dataset.act;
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
    case 'refresh':case 'repair':{
      if(act==='repair'){current().scene='mixed';current().rows=samples(project)}
      selected=new Set([...selected].filter(find));opened=null;info='已刷新，按 ID 保留仍存在的选择';focus='refresh';break;
    }
    case 'filter':filter=+id;opened=null;break;
    case 'mode':mode=!mode;if(!mode)selected.clear();opened=null;break;
    case 'pick':if(selected.has(id))selected.delete(id);else selected.add(id);break;
    case 'all':visible().forEach(x=>selected.add(x.id));focus='copy';break;
    case 'clear':selected.clear();focus='all';break;
    case 'open':case 'edit':
      opened=act==='open'&&opened?.id===id?null:{id,edit:act==='edit'||variant==='B'};
      if(opened?.edit&&!locked())focus='title';
      else if(opened&&variant==='B')focus='close';
      break;
    case 'close':focus='open:'+opened.id;opened=null;break;
    case 'jump':return message(+id===3?'目标不可用 · 已保留引用':'模拟跳转 · '+tickets[paths[id]],paths[id]);
    case 'delete':return confirmDelete(id);
    case 'copy':return copyPrompt();
    case 'settings':return message('项目操作','提示词模板 · 设置 · 技能');
    case 'more':return message('快捷操作','新增需求 · 新增 Bug · 交接 · 沉淀 · 建议盘点 · 体检');
  }
  render(focus);
};
function cycle(delta){
  if(!allowDiscard())return;
  variant='ABC'[('ABC'.indexOf(variant)+delta+3)%3];
  opened=null;mode=selected.size>0;info='';render();
}
$('prev').onclick=()=>cycle(-1);
$('next').onclick=()=>cycle(1);
$('width').onchange=()=>render();
$('scenario').onchange=$('reset').onclick=reset;
document.addEventListener('keydown',e=>{
  if(popup.open||e.altKey||e.ctrlKey||e.metaKey)return;
  if(e.key==='Escape'&&opened){if(!allowDiscard())return;const id=opened.id;opened=null;render('open:'+id);return}
  if(e.target.matches('input,textarea,select')||e.target.isContentEditable)return;
  const delta={ArrowLeft:-1,ArrowRight:1}[e.key];
  if(!delta)return;
  e.preventDefault();
  if(e.target.matches('[role=tab]'))panel.querySelector('[data-act="tab:'+((tab+delta+4)%4)+'"]').click();
  else cycle(delta);
});
reset();
