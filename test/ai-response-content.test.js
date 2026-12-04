'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { aiMessageContent } = require('../ai-response-content');

test('reads text from a standard chat-completions message', () => {
  assert.equal(aiMessageContent({ content: '{"summary":["ok"]}' }), '{"summary":["ok"]}');
});

test('reads text from array-shaped chat-completions content', () => {
  assert.equal(aiMessageContent({ content: [{ type: 'text', text: '{"summary":' }, { type: 'text', text: '[]}' }] }), '{"summary":[]}');
});
