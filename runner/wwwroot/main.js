// Страница-владелец ждёт window.cs и зовёт его напрямую: рамка с того же адреса.
const say = (message) => parent.postMessage(message, location.origin);
const load = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ответ ${r.status}`); return r; };
// Среда упала, пока запускалась: ждать её дальше нечего, страница возьмёт новую рамку.
const fell = () => say({ cs: 'crashed' }); addEventListener('error', fell); addEventListener('unhandledrejection', fell);
try {
  const { dotnet } = await import('./_framework/dotnet.js');
  const { getAssemblyExports, getConfig, runMain, localHeapViewU8, Module } = await dotnet
    .withModuleConfig({ onDownloadResourceProgress: (loaded, total) => say({ cs: 'progress', part: total ? loaded / total : 0 }) })
    .create();
  say({ cs: 'started' });
  const { Runner } = await getAssemblyExports(getConfig().mainAssemblyName);
  runMain();
  const { dir, files } = await (await load('./refs/list.json')).json();
  const dlls = await Promise.all(files.map(async (f) => new Uint8Array(await (await load(`./refs/${dir}/${f}`)).arrayBuffer())));
  for (const dll of dlls) await Runner.AddReference(dll);
  // Разметка экрана описана в Program.cs, рядом со Screen.
  const at = await Runner.ScreenAddress(), OUTPUT = 4, CHECKS = OUTPUT + 40_000, CRASH = CHECKS + 12_000;
  const cell = (i) => { const heap = localHeapViewU8(); return heap[at + i * 2] | (heap[at + i * 2 + 1] << 8); };
  const text = (counter, from) => { const heap = localHeapViewU8(), start = at + from * 2; return new TextDecoder('utf-16le').decode(heap.slice(start, start + cell(counter) * 2)); };
  globalThis.cs = {
    run: (code, tests) => Runner.Run(code, tests ?? null),
    phase: () => cell(0), output: () => text(1, OUTPUT), checks: () => text(2, CHECKS), crash: () => text(3, CRASH),
    megabytes: () => localHeapViewU8().byteLength / 1048576,
    threads: () => Module.PThread.runningWorkers.length,
  };
  say({ cs: 'ready' });
} catch (e) {
  say({ cs: 'failed', message: String(e?.message ?? e) });
}
