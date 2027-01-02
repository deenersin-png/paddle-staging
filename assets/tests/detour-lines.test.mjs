// node assets/tests/detour-lines.test.mjs — SEPTA's detour texts as lines.
import assert from 'node:assert/strict';
import { detourLines } from '../pa-day-list.js';

const t = (msg, want) => assert.deepEqual(detourLines(msg), want, msg);
t(' 24/7 Until 1159 pm on  01/09/27  SB via 17th L  - Diamond R - Broad L - Francis  Reg Rte',
  ['24/7 Until 1159 pm on 01/09/27', 'SB via 17th', 'L - Diamond', 'R - Broad', 'L - Francis Reg Rte']);
t(' M - F  7am - 6pm  Until2-09-27 SB via 62nd St  R- Grays L  -63rd Reg Rt', ['M - F 7am - 6pm Until2-09-27', 'SB via 62nd St', 'R - Grays', 'L - 63rd Reg Rt']);
t('6am  -1159pm  1/1/27 NB via Oregon Ave, /Left- Columbus Blvd, /Right-3 rd St, Reg Rt', ['6am -1159pm 1/1/27', 'NB via Oregon Ave', 'L - Columbus Blvd', 'R - 3 rd St, Reg Rt']);
t('EB via Wyoming R - Whitaker L  - G R - Wyoming REg Rte', ['EB via Wyoming', 'R - Whitaker', 'L - G', 'R - Wyoming REg Rte']);
t('WB via Market St R - 11th St R - 676 WB Continue to 76 WB Reg Rt', ['WB via Market St', 'R - 11th St', 'R - 676 WB Continue to 76 WB Reg Rt']);
t('until 1-1-27 EB cutback WB EB via 18th St L - Walnut St Reg rt Take recovery at Broad', ['until 1-1-27 EB cutback WB', 'EB via 18th St', 'L - Walnut St Reg rt Take recovery at Broad']);
t('SB via 21st St  L  - 23rd St Reg Rt then via  Weccacoe Ave  R - Snyder Ave Reg Rt', ['SB via 21st St', 'L - 23rd St Reg Rt then via Weccacoe Ave', 'R - Snyder Ave Reg Rt']);
t('EB via 76 EB  bare left to 676 EB R - Broad St exit', ['EB via 76 EB', 'bare left to 676 EB', 'R - Broad St exit']);
t(' Discontinued Transit Stop  NB Frost & Ford 24/7', ['Discontinued Transit Stop NB Frost & Ford 24/7']);
t('', []);
console.log('detour lines ok');
