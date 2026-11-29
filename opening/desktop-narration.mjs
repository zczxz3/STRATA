import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const wave = fileURLToPath(new URL('../dist/instrument/opening-voice.wav', import.meta.url));
const voice = existsSync(wave)
  ? wave : fileURLToPath(new URL('./public/instrument/opening-voice.wav', import.meta.url));

// The desktop entry uses the same authored audio and clock as the opening page.
// stdout signals actual playback. Closing the HTTP response stops this player.
const playVoice = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore
$player = New-Object System.Windows.Media.MediaPlayer
$dispatcher = [Windows.Threading.Dispatcher]::CurrentDispatcher
try {
    $player.Open([Uri]::new($env:STRATA_VOICE_FILE))
    $deadline = [Diagnostics.Stopwatch]::StartNew()
    while (-not $player.NaturalDuration.HasTimeSpan) {
        if ($deadline.Elapsed.TotalSeconds -gt 4) { throw 'Opening voice unavailable' }
        $dispatcher.Invoke([Action]{}, [Windows.Threading.DispatcherPriority]::Background)
        Start-Sleep -Milliseconds 20
    }
    $duration = $player.NaturalDuration.TimeSpan
    $offset = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - [long]$env:STRATA_VOICE_START
    if ($offset -ge $duration.TotalMilliseconds) { return }
    $player.Position = [TimeSpan]::FromMilliseconds([Math]::Max(0, $offset))
    $player.Volume = 1
    $player.Play()
    $start = $player.Position
    $deadline.Restart()
    while ($player.Position -le $start) {
        if ($deadline.Elapsed.TotalSeconds -gt 2) { throw 'Opening voice did not start' }
        $dispatcher.Invoke([Action]{}, [Windows.Threading.DispatcherPriority]::Background)
        Start-Sleep -Milliseconds 20
    }
    [Console]::WriteLine('playing')
    Start-Sleep -Milliseconds ([int]($duration - $player.Position).TotalMilliseconds + 100)
} finally {
    $player.Close()
}
`;

export function playDesktopNarration(res, offset) {
  if (process.platform !== 'win32') return res.writeHead(501).end();
  if (!/^\d{1,5}$/.test(offset || '')) return res.writeHead(400).end();
  const player = spawn('powershell.exe', ['-NoProfile','-NonInteractive','-STA','-Command',playVoice], {
    windowsHide:true, stdio:['ignore','pipe','ignore'],
    env:{...process.env, STRATA_VOICE_FILE:voice, STRATA_VOICE_START:String(Date.now() - Number(offset))},
  });
  res.once('close', () => player.kill());
  player.stdout.once('data', () => {
    if (!res.destroyed) res.writeHead(200, {'Content-Type':'text/plain'}).write('playing\n');
  });
  player.once('error', () => { if (!res.destroyed) res.writeHead(503).end(); });
  player.once('close', code => {
    if (res.destroyed || res.writableEnded) return;
    if (!res.headersSent) res.writeHead(code === 0 ? 204 : 503);
    else if (code !== 0) return res.destroy();
    res.end();
  });
}
