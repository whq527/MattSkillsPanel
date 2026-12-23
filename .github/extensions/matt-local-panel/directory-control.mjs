// 目录操作的可用状态：项目标签条已取代旧的「项目名 + ▾」历史下拉与独立文件夹按钮，
// 只把「打开当前项目目录」收进首个菜单；它的可用性与文案仍跟着当前目录走。
// 这里只算状态，不碰 DOM，便于直接验证「有没有目录」这条最容易回归的分支。

export const NO_WORKSPACE_LABEL = '未选择项目';

export function workspaceLabel(root) {
  const trimmed = typeof root === 'string' ? root.trim() : '';
  if (!trimmed) return NO_WORKSPACE_LABEL;
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) || trimmed;
}

export function directoryControlState(root) {
  const trimmed = typeof root === 'string' ? root.trim() : '';
  if (!trimmed) {
    return {
      projectLabel: NO_WORKSPACE_LABEL,
      openAvailable: false,
      openTitle: '尚未选择项目目录，暂不可打开',
      openAriaLabel: '打开当前项目目录（不可用：尚未选择项目目录）',
    };
  }
  const label = workspaceLabel(trimmed);
  return {
    projectLabel: label,
    openAvailable: true,
    openTitle: `在文件资源管理器中打开项目目录：${trimmed}`,
    openAriaLabel: `在文件资源管理器中打开项目目录：${label}`,
  };
}
