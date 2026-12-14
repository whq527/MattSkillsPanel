// 目录控制区的状态：项目名按钮同时承担「显示项目名」和「展开历史项目」两件事，
// 没有项目时它显示状态提示；右侧文件夹按钮的可用性与文案都跟着当前目录走。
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
      switchTitle: '切换历史项目；未选择目录时可先手动选择项目目录',
      switchAriaLabel: '切换历史项目',
      openAvailable: false,
      openTitle: '尚未选择项目目录',
      openAriaLabel: '尚未选择项目目录',
    };
  }
  const label = workspaceLabel(trimmed);
  return {
    projectLabel: label,
    switchTitle: `切换历史项目（当前：${trimmed}）`,
    switchAriaLabel: `切换历史项目；当前项目 ${label}`,
    openAvailable: true,
    openTitle: `在文件资源管理器中打开项目目录：${trimmed}`,
    openAriaLabel: `在文件资源管理器中打开项目目录：${label}`,
  };
}
