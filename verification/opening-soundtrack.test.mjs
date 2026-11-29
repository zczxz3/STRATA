import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

// The authoring tree uses the original FLAC. The portable distribution ships a
// lossless WAV of the same English performance for the Windows playback fallback.
const assets = [
  ['opening narration', [
    ['public/instrument/opening-voice.flac', 'eac362618659b8938c981091ef6c5a63cd9fd48612cda10e11676b2e8934bae6'],
    ['public/instrument/opening-voice.wav', '3223b6ce3b1a55d0862fa04b03f4f4fd9ff19c67ff8c9307ad6a61da50432912'],
  ]],
  ['developer entry cue', [
    ['src/developer-access.wav', 'ec4a1ed5eaee52a99157df7bd98c552c001609631525095ee43efaea31bb730b'],
    ['public/instrument/developer-cue.wav', 'ec4a1ed5eaee52a99157df7bd98c552c001609631525095ee43efaea31bb730b'],
  ]],
];

for (const [name, variants] of assets) {
  test('preserves the original ' + name, async () => {
    let found = false;
    for (const [path, digest] of variants) {
      let bytes;
      try { bytes = await readFile(new URL('../opening/' + path, import.meta.url)); }
      catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      assert.equal(createHash('sha256').update(bytes).digest('hex'), digest, path);
      found = true;
    }
    assert.ok(found, 'Missing ' + name);
  });
}
