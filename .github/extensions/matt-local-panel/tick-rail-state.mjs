// #09 与 #10 之间唯一的共享量：轨道宽度。
// 只在 applyScrollbarRailWidth 里写一次，刻度浮层、两处读取都从这里取，
// 免得两边各存一份、一边更新另一边还停在 0（刻度会画到正文上）。
export const tickRailWidth = { px: 0 };
