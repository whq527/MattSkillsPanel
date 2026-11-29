// 浏览器端分组排序：只放排序规则本身，不把服务端模块拖进页面。
// 目录名不做数字前缀约束，分组顺序因此不能靠名字；按快照下发的 updatedAt（票面时间优先、
// 文件时间兜底）倒序，同时间或都缺时间时用 id 兜底，保证刷新前后顺序稳定。
export function orderGroups(groups) {
  const timeOf = (item) => (typeof item.updatedAt === 'number' ? item.updatedAt : 0);
  return [...groups].sort((left, right) => {
    const delta = timeOf(right) - timeOf(left);
    return delta || left.id.localeCompare(right.id);
  });
}
