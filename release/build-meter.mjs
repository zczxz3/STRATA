import { fileURLToPath } from 'node:url';
import { nativeExecutable } from '../opening/native-helper.mjs';

if (process.platform === 'win32') {
  const output = fileURLToPath(new URL('../dist/native', import.meta.url));
  const source = fileURLToPath(new URL('../opening/native/PlaybackMeter.cs', import.meta.url));
  await nativeExecutable(output, source, ['/target:exe']);
}
