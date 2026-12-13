import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareReply, readReply } from '../src/agent-reply.mjs';

test('file receipts bind exact answer to job, machine, terminal and private nonce', async () => {
  const machine = 'a'.repeat(32);
  const job = { id: 'job-' + 'b'.repeat(32), machine_id: machine, pane_id: 'core:' + machine + '/t1' };
  const prompt = prepareReply(job, 'Task');
  const nonce = prompt.match(/nonce: ([a-f0-9]{64})/)[1];
  assert.ok(!JSON.stringify(job).includes(nonce));
  const valid = { job: job.id, nonce, terminal: 't1', text: '  exact 🐝\r\n' };
  let response = { code: 'pane_not_found' };
  const ctx = { coreBackend: { call(args) {
    assert.deepEqual(args, ['file', 'read', '--on', machine, '.herdr-replies/' + job.id + '.json']);
    return response;
  } } };
  const read = () => readReply(ctx, job);
  assert.equal(await read(), null);
  response = { code: 'timeout' };
  await assert.rejects(read, { code: 'timeout' });
  response = { code: 'truncated' };
  await assert.rejects(read, { code: 'reply_unavailable' });
  const publish = fields => {
    const text = JSON.stringify({ ...valid, ...fields });
    response = { code: 'ok', stdout: JSON.stringify({ first: 1, last: 1, lines: 1, text }) };
  };
  for (const fields of [{ job: 'other' }, { nonce: 'other' }, { terminal: 't2' },
    { text: nonce }, { text: '🐝'.repeat(16000) }]) {
    publish(fields);
    await assert.rejects(read, { code: 'reply_unavailable' });
  }
  publish({});
  assert.equal(await read(), valid.text);
  job.machine_id = 'local';
  await assert.rejects(read, { code: 'bridge_error' });
});
