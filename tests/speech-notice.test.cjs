const test = require('node:test');
const assert = require('node:assert/strict');
const {speechNotice, postNotice} = require('../core/speech-notice.cjs');

test('speech reservation is exact and delivery/cancellation keep the same identity', async () => {
  const calls = [];
  const notice = await speechNotice('owner', 'Ответ команды', async item => calls.push(item));
  await notice.delivered('message-id');
  await notice.cancel();
  assert.equal(calls.length, 3);
  assert.equal(new Set(calls.map(item => item.key)).size, 1);
  assert.equal(calls[0].text, 'Ответ команды');
  assert.equal(calls[1].message_id, 'message-id');
  assert.equal(calls[2].cancel, true);
});

test('missing speech app does not fail or hang chat replies', async () => {
  const before = Date.now();
  await postNotice({key: 'test', login: 'test-fixture-not-a-channel', text: 'test'});
  assert.ok(Date.now() - before < 2000);
});
