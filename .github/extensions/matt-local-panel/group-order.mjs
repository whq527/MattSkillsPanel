// 浏览器端分组排序：只放排序规则本身，不把服务端模块拖进页面。
// 目录名不做数字前缀约束，分组顺序因此不能靠名字；按扫描时下发的 groupUpdatedAt 倒序，
// 同时间用 id 兜底，保证刷新前后顺序稳定。
export function orderGroups(groups) {
  const timeOf = (item) => (typeof item.groupUpdatedAt === 'number' ? item.groupUpdatedAt : 0);
  return [...groups].sort((left, right) => {
    const delta = timeOf(right) - timeOf(left);
    return delta || left.id.localeCompare(right.id);
  });
}
