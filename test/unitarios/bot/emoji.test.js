import { expect } from 'chai';
import { esSoloEmoji } from '../../../src/utils/emoji.js';

describe('esSoloEmoji', () => {
  it('reconoce emojis solos', () => {
    for (const t of ['❤️', '🔥', '😂😂😂', ' 👍 ', '❤️🔥']) expect(esSoloEmoji(t), t).to.equal(true);
  });
  it('no es emoji solo si hay letras, números o está vacío', () => {
    for (const t of ['', '  ', 'hola', '👍 ok', '1', '???', '...', null, undefined]) expect(esSoloEmoji(t), String(t)).to.equal(false);
  });
});
