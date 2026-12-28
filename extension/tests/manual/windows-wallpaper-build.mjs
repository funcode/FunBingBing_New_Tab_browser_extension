import { execFileSync } from 'node:child_process';
import path from 'node:path';

export function buildHelper(source, output = source) {
  execFileSync('cmd.exe', ['/d', '/v:off', '/c', 'Build.cmd "%BUILD_OUTPUT%"'], {
    cwd: source, env: { ...process.env, BUILD_OUTPUT: output }, windowsVerbatimArguments: true, windowsHide: true
  });
  return path.join(output, 'ataraxia-wallpaper-host.exe');
}
