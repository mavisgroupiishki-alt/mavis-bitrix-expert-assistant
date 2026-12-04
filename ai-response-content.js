'use strict';

function aiMessageContent(message = {}) {
  const content = message && message.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part.text === 'string') return part.text;
      if (part && part.text && typeof part.text.value === 'string') return part.text.value;
      return '';
    }).join('');
  }
  return typeof message.text === 'string' ? message.text : '';
}

module.exports = { aiMessageContent };
