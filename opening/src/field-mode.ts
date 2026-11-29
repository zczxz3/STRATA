import './field-mode.css';

type FieldMode = 'dark' | 'light';
const preference = 'strata.field-mode.v1';
export const fieldChanges = new EventTarget();

function readMode(): FieldMode {
  try { return localStorage.getItem(preference) === 'light' ? 'light' : 'dark'; }
  catch { return 'dark'; }
}

let mode = readMode();
export function isDarkField() { return mode === 'dark'; }

const studio = {
  dark: { floor:'#060708', rails:0x444c51, faces:0x44494c, fill:.85 },
  light: { floor:'#f4f5f4', rails:0xc3ccce, faces:0xffffff, fill:1.24 }
};
export function shelfLighting() { return studio[mode]; }

function label(button: HTMLButtonElement) {
  const current = isDarkField() ? '暗场' : '亮场';
  const next = isDarkField() ? '亮场' : '暗场';
  button.textContent = current;
  button.title = '切换到' + next;
  button.setAttribute('aria-label', current + '，切换到' + next);
}

function apply(next: FieldMode) {
  mode = next;
  document.documentElement.dataset.field = mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isDarkField() ? '#090b0d' : '#f5f7f9');
  document.querySelectorAll<HTMLButtonElement>('button.field-switch').forEach(label);
  fieldChanges.dispatchEvent(new Event('change'));
}

export function fieldSwitch() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'field-switch';
  label(button);
  button.onclick = () => {
    const next = isDarkField() ? 'light' : 'dark';
    try { localStorage.setItem(preference, next); } catch { /* Keep the choice for this page. */ }
    apply(next);
  };
  return button;
}

function sync() {
  const saved = readMode();
  if (saved !== mode) apply(saved);
}
apply(mode);
window.addEventListener('storage', event => { if (event.key === preference || event.key === null) sync(); });
window.addEventListener('pageshow', event => { if (event.persisted) sync(); });
