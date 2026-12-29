// Выкатка новой версии: старый под получает приказ остановиться в нулевую секунду. Кто из покупателей пострадает?
export interface Rollout { spread: number; pause: number; longest: number; wait: number; grace: number; rps: number }
export interface Outcome { refused: number; cut: number; end: number; stop: number; killed: boolean }
export function rollout({ spread, pause, longest, wait, grace, rps }: Rollout): Outcome {
  const stop = Math.min(pause, grace);              // когда приложение перестаёт принимать запросы
  const refused = Math.max(0, spread - stop) * rps;  // балансировщик ещё шлёт, а под уже не слушает
  const allowed = Math.min(wait, grace - stop);      // сколько есть у начатых запросов
  const cut = Math.max(0, longest - allowed) * rps;  // длительности от 0 до longest: в моменте остановки остаток распределён так же
  return { refused: Math.round(refused), cut: Math.round(cut), end: stop + Math.min(longest, allowed), stop, killed: grace - stop < wait && longest > grace - stop };
}
