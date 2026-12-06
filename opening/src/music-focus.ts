export function playerBlurSetting() {
  const preference = 'strata.player-blur.v1';
  const label = document.createElement('label');
  label.className = 'player-blur-setting';
  label.innerHTML = '<span>唱片柔焦强度</span><span data-value aria-hidden="true"></span><input type="range" min="0" max="100" step="5" value="100">';
  const slider = label.querySelector('input')!;
  const value = label.querySelector<HTMLElement>('[data-value]')!;
  const surface = document.querySelector<HTMLElement>('.record-soft-focus');

  function apply() {
    const percent = slider.valueAsNumber;
    const description = percent === 0 ? '关闭' : percent + '%';
    value.textContent = description;
    slider.setAttribute('aria-valuetext', description);
    if (surface) {
      surface.hidden = percent === 0;
      surface.style.setProperty('--record-softness', String(percent / 100));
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
