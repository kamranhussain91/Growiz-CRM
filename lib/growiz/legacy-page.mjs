import { readFileSync } from 'node:fs';
import { themeBootstrap } from '../../public/growiz-theme.mjs';
import { loadingMarkup } from '../../public/growiz-loading.mjs';

export function legacyPage(styleHref = '/style.css') {
  return readFileSync(new URL('index.html', import.meta.url), 'utf8')
    .replace('<!--appearance-->', () => `<script>${themeBootstrap}</script>`)
    .replace('<!--loading-->', () => loadingMarkup('workspace'))
    .replace('/style.css', styleHref);
}
