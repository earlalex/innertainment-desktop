import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SEARCHABLE_SELECT_VERSION,
  rankAutocompleteOptions,
  highlightMatchHtml,
} from '../src/renderer/searchable-select.mjs';

test('Innertainment Desktop includes searchable dropdowns, Global Search autocomplete spotlight, and Shop quick-search autocomplete', () => {
  assert.match(SEARCHABLE_SELECT_VERSION, /^\d+\.\d+\.\d+$/);

  const results = rankAutocompleteOptions(
    [
      { value: 'media:dfect-prologue', label: 'D.F.E.C.T. Prologue', badge: 'ORIGINAL' },
      { value: 'shop:dibia-tarot', label: 'The Dibịa Tarot Deck', badge: 'SHOP' },
      { value: 'media:kav-automaton', label: 'Automaton (Breaking Curses EP)', badge: 'AUDIO' },
    ],
    'tarot'
  );
  assert.equal(results[0].value, 'shop:dibia-tarot');
  assert.match(highlightMatchHtml('The Dibịa Tarot Deck', 'Tarot'), /fs-ss-mark/);

  const indexHtml = fs.readFileSync(path.resolve('src/renderer/index.html'), 'utf8');
  assert.match(indexHtml, /id="global-search"/);
  assert.match(indexHtml, /id="shop-quick-search"/);
  assert.match(indexHtml, /id="prof-genre"/);
  assert.match(indexHtml, /id="dock-speed"/);

  const appMjs = fs.readFileSync(path.resolve('src/renderer/app.mjs'), 'utf8');
  assert.match(appMjs, /from '\.\/searchable-select\.mjs'/);
  assert.match(appMjs, /mountSearchableDropdowns\(/);
  assert.match(appMjs, /attachInputAutocomplete\(globalSearchEl/);
  assert.match(appMjs, /attachInputAutocomplete\(shopSearchEl/);
});
