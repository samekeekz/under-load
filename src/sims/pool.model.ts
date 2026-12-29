// Пул потоков под ровной нагрузкой. Каждый запрос 100 мс ждёт базу. Сверено с замером настоящего .NET 10 на 10 ядрах (tests/logic).
export type Mode = 'await' | 'result' | 'sync';
export interface Second { at: number; threads: number; queue: number; worst: number }
const WAIT = 100, CORES = 10;
// Когда поток ждёт задачу через .Result, пул это видит и добавляет потоки: ещё CORES сразу, дальше каждые CORES потоков пауза растёт на 25 мс, до 250.
const growth = (mode: Mode) => {
  const at: number[] = Array(CORES).fill(0);
  if (mode === 'result') { let t = 0; for (let n = 0; n < 400; n++) { t += Math.min(250, Math.floor(n / CORES) * 25); at.push(t); } }
  if (mode === 'sync') at.push(500); // синхронное ожидание пул не распознаёт: поток «просто занят», добавляет единицы
  return at;
};
export function simulate(mode: Mode, rps: number, seconds = 12): Second[] {
  const births = growth(mode), queue: { cont: boolean; from: number; ready: number }[] = [], out: Second[] = [], timers: { at: number; from: number }[] = [], release: number[] = [];
  let free = 0, born = 0, sent = 0, head = 0, tick = 0, worst = 0, busy = 0;
  for (let t = 0; t <= seconds * 1000; t++) {
    while (born < births.length && births[born] <= t && (born < CORES || queue.length - head > 0)) { free++; born++; }
    if (born < births.length && births[born] <= t) for (let i = born; i < births.length; i++) births[i]++; // очереди нет, расти незачем
    while (sent < (t * rps) / 1000) { queue.push({ cont: false, from: t, ready: t }); sent++; }
    while (release.length && release[0] <= t) { release.shift(); free++; busy--; }
    while (free > 0 && (head < queue.length || (tick < timers.length && timers[tick].at <= t))) {
      if (tick < timers.length && timers[tick].at <= t) { // срабатывание таймеров идёт вне очереди: у каждого ядра свой список таймеров, первый из списка завершается сразу, остальные встают в конец очереди
        for (let k = 0; k < CORES && tick < timers.length && timers[tick].at <= t; k++) { const one = timers[tick++]; worst = Math.max(worst, t - one.from); if (mode === 'result') { free++; busy--; } }
        while (tick < timers.length && timers[tick].at <= t) { queue.push({ cont: true, from: timers[tick].from, ready: t }); tick++; }
        continue;
      }
      const job = queue[head++];
      if (job.cont) { worst = Math.max(worst, t - job.from); if (mode === 'result') { free++; busy--; } }
      else if (mode === 'sync') { free--; busy++; release.push(t + WAIT); worst = Math.max(worst, t + WAIT - job.from); }
      else { timers.push({ at: t + WAIT, from: job.from }); if (mode === 'result') { free--; busy++; } }
    }
    if (t && t % 1000 === 0) { out.push({ at: t / 1000, threads: free + busy, queue: queue.length - head, worst: worst || (queue.length - head ? t - queue[head].from : 0) }); worst = 0; }
  }
  return out;
}

// Сколько потоков загружают ядра целиком: ядра × (1 + ожидание / счёт).
export const need = (cores: number, cpu: number, wait: number) => Math.ceil(cores * (1 + wait / cpu));
export const rate = (cores: number, threads: number, cpu: number, wait: number) => Math.min((threads * 1000) / (cpu + wait), (cores * 1000) / cpu);

// Ограниченная очередь между быстрым продюсером и медленными обработчиками, по 50 мс на штуку.
export type Full = 'none' | 'wait' | 'drop';
export function channel(rps: number, workers: number, capacity: number, full: Full, seconds = 60) {
  const out: { at: number; queue: number }[] = [{ at: 0, queue: 0 }], drain = workers * 20; let q = 0, dropped = 0, held = 0;
  for (let s = 1; s <= seconds; s++) { q = Math.max(0, q + rps - drain); if (full !== 'none' && q > capacity) { if (full === 'drop') dropped += q - capacity; else held += q - capacity; q = capacity; } out.push({ at: s, queue: q }); }
  return { points: out, dropped, held, drain, delay: drain ? q / drain : Infinity };
}
