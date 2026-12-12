'use strict';

/* exported SlashTrigger */

const SlashTrigger = (() => {
  const TRAILING_TOKEN = /(?:^|\s)\/([\p{L}0-9_-]*)$/u;

  function detectSlashToken(textBeforeCaret: string): string | null {
    const match = TRAILING_TOKEN.exec(String(textBeforeCaret || ''));
    return match ? match[1].toLowerCase() : null;
  }

  return {detectSlashToken};
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = SlashTrigger;
}
