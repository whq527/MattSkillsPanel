// 虚构项目数据，按清单原序
const tickets = {
  '.scratch/panel-search/map.md':'搜索体验 · 探索地图',
  '.scratch/topbar/spec.md':'项目标签 · 规格',
  '.scratch/topbar/issues/06-overflow.md':'#06 标签溢出',
  '.scratch/archive/issues/03-history.md':'#03 历史记录（目标不可用）'
};
const paths = Object.keys(tickets);
function samples(project) {
  const rows = project ? [
    ['把最近使用的封装放在顶部','优先显示当前工程用过的封装。'],
    ['导出物料清单前提示缺失字段','', [0]]
  ] : [
    ['切换项目时记住上次打开的视图','回到项目时恢复上次的标签。\n先考虑 **任务** 和 **待办** 两个入口。'],
    ['让搜索结果能直接跳到匹配段落','长文档里很难找到第二次命中。',[0]],
    ['增加一个只看我负责的任务的快捷键',''],
    ['窄栏下给项目标签保留更多空间','- 试试折叠低频按钮\n- 不能影响键盘切换',[1,2]],
    ['复制提示词失败时允许手动复制','保留换行和缩进。'],
    ['整理旧项目中的失效引用','先看看哪些目标已经移动。',[3]],
    ['允许拖动备注区调整高度','']
  ];
  return rows.map(([title,note,refs=[]],i)=>({
    id:(project?'b2':'a1')+'c34de56f7'+i,title,note,refs:refs.map(n=>paths[n]),
    source:i%3===1?'agent':'manual',created:'2026-12-2'+(i+1)+'T02:15:00Z',updated:'2026-12-29T0'+i+':30:00Z'
  }));
}
