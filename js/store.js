// localStorage 保存/復元
const KEY = 'introquiz.v1';
const UNKNOWN = 'introquiz.unknown.v1';
const NAMES = 'introquiz.names.v1';

export const loadState = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
export const saveState = (s) => localStorage.setItem(KEY, JSON.stringify(s));
export const clearState = () => localStorage.removeItem(KEY);

export const loadNames = () => { try { return JSON.parse(localStorage.getItem(NAMES)) || []; } catch { return []; } };
export const saveNames = (n) => localStorage.setItem(NAMES, JSON.stringify(n));

/** 誰も当てられなかった曲（次回以降の出題から除外） */
export const loadUnknown = () => { try { return new Set(JSON.parse(localStorage.getItem(UNKNOWN)) || []); } catch { return new Set(); } };
export function addUnknown(id) {
  const s = loadUnknown();
  s.add(id);
  localStorage.setItem(UNKNOWN, JSON.stringify([...s]));
}
export const clearUnknown = () => localStorage.removeItem(UNKNOWN);
