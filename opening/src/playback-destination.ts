import './playback-destination.css';
import { loadShelfArt } from './shelf-art';
import { locator, type LibrarySong } from './catalog';

export type PlaybackDestination = 'current' | 'player';

interface DestinationPicker {
  choose(song: LibrarySong, onPick: (dest: PlaybackDestination) => void, from?: HTMLElement): void;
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
    <div class="destination-record"><div class="destination-art" aria-hidden="true"></div>
      <div><p id="destination-song"></p><p id="destination-artist"></p></div>
    </div>
    <div class="destination-actions">
      <button type="button" data-current autofocus>在当前界面播放</button>
      <button type="button" data-player>前往播放器</button>
    </div>`;
  document.body.append(dialog);

  const title = dialog.querySelector<HTMLElement>('#destination-song')!;
  const artist = dialog.querySelector<HTMLElement>('#destination-artist')!;
  const currentPage = dialog.querySelector<HTMLButtonElement>('[data-current]')!;
  let pending: {pick: (dest: PlaybackDestination) => void; from?: HTMLElement} | undefined;

  const art=dialog.querySelector<HTMLElement>('.destination-art')!;
  let artwork:AbortController|undefined;

  function finish(dest?: PlaybackDestination) {
    artwork?.abort();
    const current = pending;
    pending = undefined;
    if (dialog.open) dialog.close();
    if (current?.from?.isConnected && !dialog.open) current.from.focus({preventScroll: true});
    if (dest) current?.pick(dest);
  }

  currentPage.onclick = () => finish('current');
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
      artwork?.abort(); art.replaceChildren();
      const {signal}=artwork=new AbortController();
      void loadShelfArt(song.list?'library-art?'+locator(song):undefined,song.bundled,signal).then(image=>{
        if(image && !signal.aborted)art.replaceChildren(image);
      });
      title.textContent = song.title;
      artist.textContent = song.artist.trim();
      if (!dialog.open) dialog.showModal();
      currentPage.focus({preventScroll: true});
    },
    close: () => finish(),
  };
  return picker;
}

