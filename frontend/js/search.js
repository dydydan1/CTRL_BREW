// The search box in the top bar and the menu it filters share this one value.
let term = '';
const listeners = new Set();
export const getSearch = () => term;
export const onSearch = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export function setSearch(value) {
  if (value === term) return;
  term = value;
  listeners.forEach((fn) => fn(term));
}
