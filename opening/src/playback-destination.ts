import './playback-destination.css';

export type PlaybackDestination = 'box' | 'player';

interface DestinationPicker {
  choose(song: {title: string; artist: string}, onPick: (dest: PlaybackDestination) => void, from?: HTMLElement): void;
  close(): void;
}

let picker: DestinationPicker | undefined;

export function mountPlaybackDestination(): DestinationPicker {
  if (picker) return picker;

  const dialog = document.createElement('dialog');
  dialog.id = 'playback-destination';
  dialog.setAttribute('aria-labelledby', 'destination-heading');
  dialog.setAttribute('aria-describedby', 'destination-song destination-artist');
  dialog.innerHTML = `
    <header>
      <h2 id="destination-heading">选择播放位置</h2>
      <button type="button" data-cancel>取消</button>
    </header>
    <p id="destination-song"></p>
    <p id="destination-artist"></p>
    <div class="destination-actions">
      <button type="button" data-box autofocus>在音乐盒播放</button>
      <button type="button" data-player>前往播放器</button>
    </div>`;
  document.body.append(dialog);

  const title = dialog.querySelector<HTMLElement>('#destination-song')!;
  const artist = dialog.querySelector<HTMLElement>('#destination-artist')!;
  const box = dialog.querySelector<HTMLButtonElement>('[data-box]')!;
  let pending: {pick: (dest: PlaybackDestination) => void; from?: HTMLElement} | undefined;

  function finish(dest?: PlaybackDestination) {
    const current = pending;
    pending = undefined;
    if (dialog.open) dialog.close();
    if (current?.from?.isConnected && !dialog.open) current.from.focus({preventScroll: true});
    if (dest) current?.pick(dest);
  }

  box.onclick = () => finish('box');
  dialog.querySelector<HTMLButtonElement>('[data-player]')!.onclick = () => finish('player');
  dialog.querySelector<HTMLButtonElement>('[data-cancel]')!.onclick = () => finish();
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    finish();
  });
  dialog.addEventListener('close', () => {
    // Native close events are queued. A newer choice may already be open.
    if (!dialog.open && pending) finish();
  });

  picker = {
    choose(song, onPick, from) {
      const focused = document.activeElement;
      const opener = focused instanceof HTMLElement && !dialog.contains(focused) ? focused : pending?.from;
      pending = {pick: onPick, from: from ?? opener};
      title.textContent = song.title;
      artist.textContent = song.artist.trim();
      if (!dialog.open) dialog.showModal();
      box.focus({preventScroll: true});
    },
    close: () => finish(),
  };
  return picker;
}
