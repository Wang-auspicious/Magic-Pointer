import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import test from 'node:test';

import { FrameCaptureWorkerClient } from '../electron/frame_capture_worker_client';

const fixture = JSON.parse(readFileSync('tests/fixtures/frame-lease-v1.json', 'utf8'));

class FakeChild extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;

  kill(): boolean {
    this.killed = true;
    return true;
  }
}

function harness(timeoutMs = 1000, logger?: (event: unknown) => void) {
  const children: FakeChild[] = [];
  let wire = '';
  const client = new FrameCaptureWorkerClient({
    requestTimeoutMs: timeoutMs,
    logger,
    spawnWorker: () => {
      const child = new FakeChild();
      child.stdin.on('data', chunk => { wire += String(chunk); });
      children.push(child);
      return child as never;
    },
  });
  return {
    children,
    client,
    requests() {
      return wire.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    },
  };
}

const armRequest = {
  epochId: 'epoch-1',
  targetWindow: { hwnd: 42, processId: 7, processName: 'demo.exe', title: 'Demo' },
  surfaceBoundsPx: [0, 0, 1920, 1080] as [number, number, number, number],
  displayId: 'display-1',
  scaleFactor: 1,
  overlayExcluded: true,
};

const commitRequest = {
  epochId: 'epoch-1',
  committedAtMonotonicMs: 1300,
  gesture: { coordinateSpace: 'physical_screen_pixels' as const, strokes: [] },
};

test('reuses one persistent child across arm and commit', async () => {
  const { children, client, requests } = harness();
  const armed = client.arm(armRequest);
  assert.equal(children.length, 1);
  let request = requests().at(-1)!;
  children[0].stdout.write(`${JSON.stringify({ id: request.id, result: { armed: true } })}\n`);
  await armed;

  const committed = client.commit(commitRequest);
  request = requests().at(-1)!;
  children[0].stdout.write(`${JSON.stringify({ id: request.id, result: fixture })}\n`);
  const lease = await committed;

  assert.equal(children.length, 1);
  assert.equal(lease.frameLeaseId, 'frame-1');
  assert.ok(Object.isFrozen(lease));
});

test('correlates delayed replies by request id', async () => {
  const { children, client, requests } = harness();
  const first = client.arm({ ...armRequest, epochId: 'epoch-a' });
  const second = client.arm({ ...armRequest, epochId: 'epoch-b' });
  const [firstRequest, secondRequest] = requests();

  children[0].stdout.write(
    `${JSON.stringify({ id: secondRequest.id, result: { armed: true } })}\n`,
  );
  children[0].stdout.write(
    `${JSON.stringify({ id: firstRequest.id, result: { armed: true } })}\n`,
  );

  await Promise.all([first, second]);
  assert.equal(children.length, 1);
});

test('malformed output rejects only the oldest affected request', async () => {
  const { children, client, requests } = harness();
  const first = client.arm({ ...armRequest, epochId: 'epoch-a' });
  const second = client.arm({ ...armRequest, epochId: 'epoch-b' });
  const secondId = requests()[1].id;

  children[0].stdout.write('not-json\n');
  await assert.rejects(first, /protocol_invalid_json/);
  children[0].stdout.write(`${JSON.stringify({ id: secondId, result: { armed: true } })}\n`);
  await second;

  assert.equal(client.protocolErrors.at(-1)?.code, 'protocol_invalid_json');
});

test('process exit rejects every pending request', async () => {
  const { children, client } = harness();
  const first = client.arm({ ...armRequest, epochId: 'epoch-a' });
  const second = client.arm({ ...armRequest, epochId: 'epoch-b' });

  children[0].emit('close', 17, null);

  await assert.rejects(first, /worker_exited/);
  await assert.rejects(second, /worker_exited/);
});

test('commit timeout sends a best-effort epoch cancellation', async () => {
  const { client, requests } = harness(15);

  await assert.rejects(client.commit(commitRequest), /request_timeout/);
  const methods = requests().map(request => request.method);
  assert.deepEqual(methods, ['commit', 'cancel']);
  assert.equal(requests()[1].params.epochId, 'epoch-1');
});

test('protocol logs contain metadata but never frame contents', async () => {
  const logged: unknown[] = [];
  const { children, client, requests } = harness(1000, event => logged.push(event));
  const secretFixture = {
    ...fixture,
    localArtifact: { ...fixture.localArtifact, path: 'D:/SECRET-FRAME.png' },
    contentHash: 'sha256:SECRET-CONTENT-HASH',
  };
  const committed = client.commit(commitRequest);
  const request = requests()[0];
  children[0].stdout.write(`${JSON.stringify({ id: request.id, result: secretFixture })}\n`);
  await committed;

  const serialized = JSON.stringify(logged);
  assert.doesNotMatch(serialized, /SECRET-FRAME|SECRET-CONTENT-HASH/);
  assert.match(serialized, /commit/);
});

test('acknowledged shutdown treats the following process exit as expected', async () => {
  const { children, client, requests } = harness();
  const armed = client.arm(armRequest);
  const armRpc = requests()[0];
  children[0].stdout.write(`${JSON.stringify({ id: armRpc.id, result: { armed: true } })}\n`);
  await armed;
  const shutdown = client.shutdown();
  const request = requests()[1];
  children[0].stdout.write(
    `${JSON.stringify({ id: request.id, result: { shutdown: true } })}\n`,
  );
  await shutdown;
  children[0].emit('close', 0, null);

  assert.equal(client.protocolErrors.some(error => error.code === 'worker_exited'), false);
});
