// localStorage 保存/復元
const KEY = 'introquiz.v1';
const NAMES = 'introquiz.names.v1';

export const loadState = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
export const saveState = (s) => localStorage.setItem(KEY, JSON.stringify(s));
export const clearState = () => localStorage.removeItem(KEY);

export const loadNames = () => { try { return JSON.parse(localStorage.getItem(NAMES)) || []; } catch { return []; } };
export const saveNames = (n) => localStorage.setItem(NAMES, JSON.stringify(n));

// ---- 出題の記録（次のゲームから除外する曲） ----
// played: 出題した曲（正解の有無を問わず） / unknown: 誰も当てられなかった曲 / skipped: スキップした曲
const REC = { played: 'introquiz.played.v1', unknown: 'introquiz.unknown.v1', skipped: 'introquiz.skipped.v1' };

export const loadRecord = (kind) => { try { return new Set(JSON.parse(localStorage.getItem(REC[kind])) || []); } catch { return new Set(); } };
export function addRecord(kind, id) {
  const s = loadRecord(kind);
  if (s.has(id)) return;
  s.add(id);
  localStorage.setItem(REC[kind], JSON.stringify([...s]));
}
export const clearRecord = (kind) => localStorage.removeItem(REC[kind]);
export const clearAllRecords = () => Object.keys(REC).forEach(clearRecord);

/** 次のゲームで除外する曲（全記録の和集合） */
export const loadExclude = () => new Set(Object.keys(REC).flatMap((k) => [...loadRecord(k)]));

// ---- 除外アーティスト（ずっと出さない） ----
const EXA = 'introquiz.exArtists.v1';
export const loadExArtists = () => { try { return new Set(JSON.parse(localStorage.getItem(EXA)) || []); } catch { return new Set(); } };
export const saveExArtists = (set) => localStorage.setItem(EXA, JSON.stringify([...set]));

