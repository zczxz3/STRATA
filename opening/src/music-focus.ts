export function playerBlurSetting() {
  const preference = 'strata.player-blur.v1';
  const label = document.createElement('label');
  label.className = 'player-blur-setting';
  label.innerHTML = '<span>播放器模糊强度</span><span data-value aria-hidden="true"></span><input type="range" min="0" max="100" step="5" value="100">';
  const slider = label.querySelector('input')!;
  const value = label.querySelector<HTMLElement>('[data-value]')!;
  const lens = document.querySelector<HTMLElement>('.deck-lens');

  function apply() {
    const percent = slider.valueAsNumber;
    const description = percent === 0 ? '关闭' : percent + '%';
    value.textContent = description;
    slider.setAttribute('aria-valuetext', description);
    if (lens) {
      lens.hidden = percent === 0;
      lens.style.setProperty('--player-blur-scale', String(percent / 100));
    }
  }
  function restore() {
    try {
      const saved = localStorage.getItem(preference);
      slider.value = saved?.trim() && Number.isFinite(Number(saved)) ? saved : slider.max;
    } catch { /* Keep the current value if storage is unavailable. */ }
    apply();
  }
  slider.addEventListener('input', () => {
    apply();
    try { localStorage.setItem(preference, slider.value); } catch { /* Still applies on this page. */ }
  });
  window.addEventListener('storage', event => {
    if (event.key === preference || event.key === null) restore();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) restore(); });
  restore();
  return label;
}

export function attachMusicFocus(deck: HTMLElement) {
  const lens = deck.querySelector<HTMLElement>('.deck-lens')!;
  const hover = matchMedia('(any-hover: hover) and (any-pointer: fine)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let pointer: { x: number; y: number } | null = null;
  let keyTarget: HTMLElement | null = null;
  let frame = 0;

  function position() {
    frame = 0;
    const rect = deck.getBoundingClientRect();
    const field = keyTarget?.getBoundingClientRect();
    const x = field ? field.left + field.width / 2 : pointer?.x;
    const y = field ? field.top + field.height / 2 : pointer?.y;
    if (x == null || y == null || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
      lens.style.removeProperty('--focus-x');
      lens.style.removeProperty('--focus-y');
      return;
    }
    lens.style.setProperty('--focus-x', (100 * (x - rect.left) / rect.width).toFixed(2) + '%');
    lens.style.setProperty('--focus-y', (100 * (y - rect.top) / rect.height).toFixed(2) + '%');
  }
  function update() {
    if (!lens.hidden && !frame) frame = requestAnimationFrame(position);
  }
  function reset() {
    pointer = null;
    keyTarget = null;
    update();
  }
  deck.addEventListener('pointermove', event => {
    if (!hover.matches || reduced.matches || event.pointerType === 'touch') return;
    keyTarget = null;
    pointer = {x: event.clientX, y: event.clientY};
    update();
  }, {passive: true});
  deck.addEventListener('pointerleave', () => {
    pointer = null;
    update();
  });
  deck.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch') reset();
  }, {passive: true});
  deck.addEventListener('focusin', event => {
    if (event.target instanceof HTMLElement && event.target.matches(':focus-visible')) {
      pointer = null;
      keyTarget = event.target;
      update();
    }
  });
  deck.addEventListener('focusout', () => {
    keyTarget = null;
    update();
  });
  window.addEventListener('blur', reset);
  window.addEventListener('scroll', update, {passive: true});
  window.addEventListener('resize', update);
  hover.addEventListener('change', reset);
  reduced.addEventListener('change', reset);
}
