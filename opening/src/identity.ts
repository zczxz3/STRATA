import './identity.css';
import {composeShare,openShareFile} from './share-entry';
import { identityScan } from './identity-scan';
import offsetMap from './edit-displacement.svg';

const fields = [
  { key: 'name', label: 'NAME', hint: '姓名或代号', row: 'primary', length: 80 },
  { key: 'code', label: 'RECORD ID', hint: '档案编号', row: 'primary', length: 40 },
  { key: 'sex', label: 'SEX', hint: '性别', row: 'details', length: 40 },
  { key: 'age', label: 'AGE', hint: '年龄', row: 'details', length: 3 },
  { key: 'nationality', label: 'NATIONALITY', hint: '国籍', row: 'details', length: 80 },
  { key: 'occupation', label: 'OCCUPATION', hint: '职业', row: 'details', length: 80 },
] as const;
type Field = typeof fields[number]['key'];
type RecordFields = Partial<Record<Field, string>>;
export type ProfileEntry = 'sequence' | 'quick' | 'direct';
const storageKey = 'strata.identity.v1';
interface Identity { fields: RecordFields; damaged?: boolean; migrated?: string }
function stored() {
  try { return localStorage.getItem(storageKey); } catch { return null; }
}
function readIdentity(raw: string | null): Identity | null {
  if (raw === null) return null;
  const damaged: Identity = {fields: {}, damaged: true};
  try {
    const data = JSON.parse(raw);
    if (!data?.fields || typeof data.fields !== 'object' || Array.isArray(data.fields)) return damaged;
    const values: RecordFields = {};
    for (const {key, length} of fields) {
      if (typeof data.fields[key] === 'string') values[key] = data.fields[key].trim().slice(0, length);
    }
    if (data.version === 2 || (data.version === 1 && 'protection' in data)) {
      delete data.protection;
      data.version = 1;
      return {fields: values, migrated: JSON.stringify(data)};
    }
    if (data.version === 1) return {fields: values};
    return {...damaged, fields: values};
  } catch { return damaged; }
}

export function identityProfile(reduced: MediaQueryList) {
  const slot = document.querySelector<HTMLTemplateElement>('#identity-template')!;
  const root = slot.content.querySelector<HTMLElement>('#identity-profile')!;
  const byId = (id: string) => root.querySelector<HTMLElement>('#' + id)!;
  const actions = byId('identity-actions');
  slot.before(root);
  const form = byId('identity-form') as HTMLFormElement;
  const title = byId('identity-title'), notice = byId('identity-notice');
  const portrait = byId('identity-scan') as HTMLCanvasElement;
  byId('identity-share').onclick=()=>composeShare();
  byId('identity-receive').onclick=openShareFile;
  const scan = identityScan(portrait, reduced, form);
  const fingerprint = byId('fingerprint-scan'), editButton = byId('identity-edit') as HTMLButtonElement;
  const grain = byId('edit-grain'), displacement = byId('edit-offset');
  byId('edit-offset-map').setAttribute('href', offsetMap);
  const reflection = fingerprint.querySelector<HTMLCanvasElement>('.print-reflection')!;
  function reflectPortrait() {
    const ctx = reflection.getContext('2d');
    const side = Math.min(portrait.width, portrait.height) * .76;
    if (!ctx || !side) return;
    ctx.setTransform(-1, 0, 0, 1, reflection.width, 0);
    ctx.clearRect(0, 0, reflection.width, reflection.height);
    ctx.drawImage(portrait, (portrait.width - side) * .5, (portrait.height - side) * .28, side, side,
      0, 0, reflection.width, reflection.height);
  }
  let snapshot = stored(), saved = readIdentity(snapshot), editing = false;
  let unlockAnimation: Animation | null = null;
  function stopUnlock() {
    unlockAnimation?.cancel();
    unlockAnimation = null;
    fingerprint.hidden = true;
    delete root.dataset.unlock;
    form.inert = false;
    editButton.disabled = Boolean(saved?.damaged);
  }
  function withStorageLock<T>(operation: () => T) {
    return navigator.locks ? navigator.locks.request(storageKey, operation) : Promise.resolve().then(operation);
  }
  function migrateRecord() {
    const baseline = snapshot, cleaned = saved?.migrated;
    if (!cleaned) return;
    void withStorageLock(() => {
      if (snapshot !== baseline || stored() !== baseline) return;
      localStorage.setItem(storageKey, cleaned);
      snapshot = cleaned;
      if (saved) delete saved.migrated;
    }).catch(() => { /* Read-only storage can still display the old archive. */ });
  }
  migrateRecord();
  const controls = fields.map(field => {
    const wrap = document.createElement('div');
    wrap.className = 'identity-field field-' + field.key;
    const label = document.createElement('label');
    const english = document.createElement('span');
    english.lang = 'en';
    english.textContent = field.label;
    const translation = document.createElement('small');
    translation.textContent = field.hint;
    label.append(english, ' ', translation);
    const input = document.createElement('input');
    input.name = field.key;
    input.id = 'identity-' + field.key;
    label.htmlFor = input.id;
    input.maxLength = field.length;
    if (field.key === 'age') {
      input.inputMode = 'numeric';
      input.pattern = '[0-9]{1,3}';
      input.title = '请输入 0 至 999 的整数，或留空';
    }
    const output = document.createElement('span');
    output.className = 'profile-value';
    wrap.append(label, input, output);
    byId('identity-' + field.row).append(wrap);
    return { key: field.key, hint: field.hint, input, output };
  });
  function showFields(edit: boolean) {
    const hasValues = saved && Object.values(saved.fields).some(Boolean);
    title.textContent = edit ? 'IDENTIFICATION' : hasValues ? 'IDENTIFIED' : 'UNKNOWN';
    for (const {key, hint, input, output} of controls) {
      const value = saved?.fields[key] || '';
      input.value = value;
      input.hidden = !edit;
      output.hidden = edit;
      output.textContent = value;
      output.title = value;
      output.classList.toggle('redacted', !value);
      if (value) {
        output.removeAttribute('role');
        output.removeAttribute('aria-label');
      } else {
        output.setAttribute('role', 'img');
        output.setAttribute('aria-label', hint + '未填写');
      }
      output.dir = 'auto';
    }
  }
  function render(edit: boolean, message = '') {
    stopUnlock();
    editing = edit;
    root.dataset.mode = edit ? 'edit' : 'read';
    showFields(edit);
    byId('identity-save').hidden = !edit;
    byId('identity-skip').hidden = !edit || saved !== null;
    byId('identity-cancel').hidden = !edit || saved === null;
    editButton.hidden = edit;
    byId('identity-share').hidden=byId('identity-receive').hidden=edit;
    byId('identity-terminal').hidden = edit;
    document.getElementById('play')!.hidden = edit;
    notice.textContent = saved?.damaged ? '档案格式无法读取。' : message || (edit ? '各项均可留空' : '');
  }
  function reveal(length: 'sequence' | 'short') {
    if (form.hasAttribute('data-reveal')) {
      delete form.dataset.reveal;
      // A user can skip registration while the same fields are still revealing.
      // Commit the old style before starting the readout for the saved record.
      form.getBoundingClientRect();
    }
    if (!reduced.matches) form.dataset.reveal = length;
  }
  form.addEventListener('animationend', event => {
    if (event.animationName === 'decode-tag' && event.target instanceof HTMLElement
        && event.target.classList.contains('field-occupation')) delete form.dataset.reveal;
  });
  function sync() {
    const latest = stored();
    if (latest === snapshot) return true;
    snapshot = latest;
    if (saved?.migrated === latest) {
      delete saved.migrated;
      return true;
    }
    saved = readIdentity(latest);
    migrateRecord();
    render(saved === null, '本地档案已更新，请重新操作。');
    return false;
  }
  window.addEventListener('storage', e => { if (root.isConnected && (!e.key || e.key === storageKey)) sync(); });
  async function write(values: RecordFields) {
    const baseline = snapshot;
    let committed = false;
    const persist = () => {
      if (committed) return true;
      if (!sync() || baseline !== snapshot || root.hidden) return false;
      const raw = JSON.stringify({version: 1, fields: values});
      localStorage.setItem(storageKey, raw);
      snapshot = raw;
      saved = {fields: values};
      committed = true;
      return true;
    };
    // A reload can discard a queued lock callback, even just after clicking Save.
    const flush = () => {
      try { persist(); } catch { notice.textContent = '浏览器未能保存档案。'; }
    };
    window.addEventListener('pagehide', flush);
    try {
      return await withStorageLock(persist);
    } catch {
      notice.textContent = '保存失败，请检查浏览器的本地存储权限后重试。';
      return false;
    } finally {
      window.removeEventListener('pagehide', flush);
    }
  }
  function detach() {
    scan(false);
    root.remove();
  }
  window.addEventListener('pagehide', () => {
    if (!root.isConnected) return;
    if (unlockAnimation) render(false);
    detach();
  });
  window.addEventListener('pageshow', event => {
    if (!event.persisted || root.hidden || root.isConnected) return;
    // Keep the edited controls and their draft when restoring a cached page.
    slot.before(root);
    sync();
    scan(true);
  });
  function showRecord(message = '') {
    root.classList.remove('scan-entry');
    render(false, message);
    reveal('short');
    title.focus({preventScroll:true});
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!sync() || !editing || root.hidden) return;
    const values: RecordFields = {};
    for (const {key, input} of controls) {
      const value = input.value.trim();
      if (value) values[key] = value;
    }
    if (await write(values)) showRecord('档案已保存');
  });
  form.addEventListener('focusin', event => {
    if (event.target instanceof HTMLInputElement) delete form.dataset.reveal;
  });
  byId('identity-skip').addEventListener('click', async () => {
    if (sync() && editing && !saved && await write({})) showRecord();
  });
  async function playUnlockStage(target: Element, frames: Keyframe[], duration: number, easing = 'linear') {
    const animation = target.animate(frames, {duration, easing, fill: 'both'});
    unlockAnimation = animation;
    try {
      await animation.finished;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return false;
      throw error;
    }
    if (unlockAnimation !== animation || !sync() || root.hidden) return false;
    animation.cancel();
    return true;
  }
  function enterEditor() {
    render(true);
    controls[0].input.focus({preventScroll:true});
  }
  editButton.addEventListener('click', async () => {
    if (!sync() || editing || unlockAnimation || root.hidden || !saved || saved.damaged) return;
    const duration = reduced.matches ? 160 : 1200;
    delete form.dataset.reveal;
    form.inert = true;
    root.style.setProperty('--scan-time', duration + 'ms');
    reflectPortrait();
    fingerprint.hidden = false;
    editButton.disabled = true;
    notice.textContent = '正在解锁…';
    const frames = reduced.matches ? [{opacity: 1}, {opacity: 1}] : [
      {opacity: 0}, {opacity: 1, offset: .1}, {opacity: 1, offset: .85}, {opacity: 0},
    ];
    if (!await playUnlockStage(fingerprint, frames, duration)) return;
    fingerprint.hidden = true;
    if (reduced.matches) return enterEditor();

    if (controls.some(({output}) => output.classList.contains('redacted'))) {
      root.dataset.unlock = 'wipe';
      if (!await playUnlockStage(form, [{'--redaction-cut':'0%'}, {'--redaction-cut':'100%'}],
        390, 'cubic-bezier(.45,0,.22,1)')) return;
    }
    const shift = Math.min(92, root.clientWidth * .10);
    displacement.setAttribute('scale', String(shift));
    root.dataset.unlock = 'burst';
    if (!await playUnlockStage(grain, [{opacity:.12}, {opacity:.37}], 88)) return;

    // Swap the live fields under peak interference. Focus only after the picture settles.
    showFields(true);
    root.dataset.unlock = 'settle';
    displacement.setAttribute('scale', String(-shift * .48));
    if (await playUnlockStage(grain, [{opacity:.27}, {opacity:0}], 115, 'ease-out')) enterEditor();
  });
  reduced.addEventListener('change', () => {
    if (reduced.matches && unlockAnimation && !root.hidden && sync()) enterEditor();
  });
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !unlockAnimation) return;
    event.preventDefault();
    render(false);
    editButton.focus({preventScroll:true});
  });
  byId('identity-cancel').addEventListener('click', () => {
    render(false);
    reveal('short');
    byId('identity-edit').focus();
  });
  return {
    show(entry: ProfileEntry) {
      if (!root.isConnected) slot.before(root);
      sync();
      root.hidden = actions.hidden = false;
      root.classList.toggle('scan-entry', entry === 'sequence');
      render(saved === null);
      scan(true, entry === 'sequence');
      reveal(entry === 'sequence' ? 'sequence' : 'short');
      if (entry !== 'direct') title.focus({preventScroll:true});
    },
    hide() {
      stopUnlock();
      root.hidden = actions.hidden = true;
      root.classList.remove('scan-entry');
      delete form.dataset.reveal;
      detach();
    },
  };
}
