// 正文检索的防抖：只在输入停顿后发起一次请求；清空、切换模式与刷新走立即路径并取消在途计时。
// 计时器由调用方注入，因此可以在 node:test 里用受控时钟断言，不必真的等 250ms。

export const BODY_SEARCH_DEBOUNCE_MS = 250;

export function createDebounce(delay, run) {
  let timer = null;
  const cancel = () => {
    if (timer === null) return false;
    clearTimeout(timer);
    timer = null;
    return true;
  };
  const isPending = () => timer !== null;
  return {
    schedule() {
      cancel();
      timer = setTimeout(() => {
        timer = null;
        run();
      }, delay);
    },
    flush() {
      if (timer === null) return false;
      cancel();
      run();
      return true;
    },
    cancel,
    isPending,
  };
}
