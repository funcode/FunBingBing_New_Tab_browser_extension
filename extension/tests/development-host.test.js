import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('development host conflicts identify the existing registration and preserve it', {
  skip: process.platform !== 'win32'
}, t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ataraxia-host-'));
  const host = 'com.idealland.ataraxia_test_' + randomUUID().replaceAll('-', '');
  const key = 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\' + host;
  t.after(() => {
    spawnSync('reg.exe', ['delete', key, '/f'], { windowsHide: true });
    fs.rmSync(temp, { recursive: true, force: true });
  });

  const script = path.join(temp, 'Register-DevelopmentHost.ps1');
  const source = fs.readFileSync(new URL('../native/windows/Register-DevelopmentHost.ps1', import.meta.url), 'utf8');
  const original = "'com.idealland.ataraxia_wallpaper'";
  assert.equal(source.split(original).length, 2);
  fs.writeFileSync(script, source.replace(original, "'" + host + "'"));
  const [first, second] = ['first build', 'second build'].map(dir => {
    const helper = path.join(temp, dir, 'helper.exe');
    fs.mkdirSync(path.dirname(helper));
    fs.writeFileSync(helper, '');
    return helper;
  });
  const id = 'abcdefghijklmnop'.repeat(2);
  const run = (helper, ...args) => spawnSync('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
    '-Browser', 'Chrome', '-HelperPath', helper, '-ExtensionId', id, ...args
  ], { encoding: 'utf8', windowsHide: true });
  const initial = run(first);
  assert.equal(initial.status, 0, initial.stderr);
  const manifest = initial.stdout.trim();
  const contents = fs.readFileSync(manifest, 'utf8');

  function conflict() {
    const result = run(second);
    assert.equal(result.status, 1, result.stderr);
    const message = result.stderr.replace(/\r?\n/g, '');
    assert.match(message, /Chrome.*per-user/i);
    assert.ok(message.includes(manifest), message);
    assert.ok(execFileSync('reg.exe', ['query', key, '/ve'], { encoding: 'utf8' }).includes(manifest));
    assert.deepEqual(fs.readdirSync(path.dirname(second)), ['helper.exe']);
    return message;
  }

  const message = conflict();
  assert.ok(message.includes(first), message);
  assert.ok(message.includes('-ExtensionId ' + id), message);
  assert.match(message, /-Remove/);
  assert.equal(fs.readFileSync(manifest, 'utf8'), contents);

  const changed = contents.replace('stdio', 'other');
  fs.writeFileSync(manifest, changed);
  const unknown = conflict();
  assert.match(unknown, /unrecognized/i);
  assert.doesNotMatch(unknown, /-Remove/);
  assert.equal(fs.readFileSync(manifest, 'utf8'), changed);

  fs.unlinkSync(manifest);
  const missing = conflict();
  assert.match(missing, /missing/i);
  assert.doesNotMatch(missing, /-Remove/);
  assert.equal(fs.existsSync(manifest), false);

  fs.writeFileSync(manifest, contents);
  const removal = run(first, '-Remove');
  assert.equal(removal.status, 0, removal.stderr);
  assert.equal(fs.existsSync(manifest), false);
  const retry = run(second);
  assert.equal(retry.status, 0, retry.stderr);
  assert.equal(JSON.parse(fs.readFileSync(retry.stdout.trim(), 'utf8')).path, second);
});
