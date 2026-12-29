// Лаборатории: заготовка обязана быть красной, эталон зелёным. node tools/check-labs.mjs [id …]
// Базы и брокеры поднимаются из compose.yml самой лаборатории под своим именем и потом удаляются вместе с данными.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import labs from '../labs/labs.mjs';

const root = path.resolve(import.meta.dirname, '../labs'), only = process.argv.slice(2), dotnet = process.env.DOTNET ?? 'dotnet'; let bad = 0;
const sh = (cmd, args, cwd) => { const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 280_000, env: { ...process.env, DOTNET_CLI_UI_LANGUAGE: 'en', DOTNET_NOLOGO: '1' } }); return { code: r.status, text: (r.stdout ?? '') + (r.stderr ?? '') }; };
for (const lab of labs.filter((l) => !only.length || only.includes(l.id))) {
  const dir = path.join(root, lab.id), compose = fs.existsSync(path.join(dir, 'compose.yml')), say = (ok, text) => { if (!ok) bad++; console.log(`${ok ? 'ок ' : 'НЕТ'} ${lab.id}: ${text}`); };
  if (compose) { const up = sh('docker', ['compose', '-p', `under-load-${lab.id}`, 'up', '-d', '--wait'], dir); if (up.code) { say(false, 'docker compose: ' + up.text.slice(-400)); continue; } }
  try {
    const total = (t) => { const m = t.match(/Failed:\s*(\d+), Passed:\s*(\d+)/); return m ? { failed: +m[1], passed: +m[2] } : undefined; };
    const start = sh(dotnet, ['test', '-v', 'q'], dir), a = total(start.text); say(a?.failed > 0, a ? `заготовка: упало ${a.failed}, прошло ${a.passed}` : 'заготовка не собралась: ' + start.text.slice(-500));
    const good = sh(dotnet, ['test', '-v', 'q', '-p:Solution=true'], dir), b = total(good.text); say(good.code === 0 && b && !b.failed, b ? `эталон: упало ${b.failed}, прошло ${b.passed}${b.failed ? '\n' + good.text.slice(-1500) : ''}` : 'эталон: ' + good.text.slice(-800));
  } finally { if (compose) sh('docker', ['compose', '-p', `under-load-${lab.id}`, 'down', '-v'], dir); }
}
console.log(bad ? `Лаборатории: неверно ${bad}` : 'Лаборатории в порядке'); process.exit(bad ? 1 : 0);
