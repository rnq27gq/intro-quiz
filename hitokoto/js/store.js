// localStorage 保存/復元
const KEY = 'hitokoto.state.v1';
const NAMES = 'hitokoto.names.v1';
const USED = 'hitokoto.used.v1';

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };

export const loadState = () => read(KEY, null);
export const saveState = (s) => localStorage.setItem(KEY, JSON.stringify(s));
export const clearState = () => localStorage.removeItem(KEY);

export const loadNames = () => read(NAMES, []);
export const saveNames = (n) => localStorage.setItem(NAMES, JSON.stringify(n));

/** 出題済みのお題（表記）。次のゲームでは後回しにする */
export const loadUsed = () => new Set(read(USED, []));
export function addUsed(text) {
  const s = loadUsed();
  if (s.has(text)) return;
  s.add(text);
  localStorage.setItem(USED, JSON.stringify([...s]));
}
export const clearUsed = () => localStorage.removeItem(USED);
