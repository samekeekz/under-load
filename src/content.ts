import type { GqlCheck } from './engines/gql';
import type { GqlOptions } from './engines/gql.schema';
import type { RedisCheck } from './engines/redis';
import raw from './generated/index.json';
import type { Rule } from './engines/rules';
import type { SqlCheck } from './engines/plan';
import type { Case, Choice, Node, Wire } from './blocks/design.model';

export interface Option { ok: boolean; text: string; why?: string }
export interface Question { key: string; text: string; code?: string; options?: Option[]; answer?: string; hint?: string; why: string }
export type Lang = 'cs' | 'sql' | 'redis' | 'lua' | 'gql' | 'sdl';
export interface GqlParts { with?: GqlOptions; vars?: Record<string, unknown>; toggles?: (keyof GqlOptions)[] }
export interface Source { type: string; lang: string; title: string; url: string; why: string }
type B<K extends string, T> = { kind: K; id: string } & T;
export type Block =
  | { kind: 'text'; id?: undefined; html: string }
  | B<'predict', { q: Question }> | B<'q', { q: Question }> | B<'quiz', { list: Question[] }>
  | B<'run', { lang: Lang; code: string; hang?: boolean; before?: string; call?: string } & GqlParts>
  | B<'task', { lang: Lang; text: string; start: string; solution: string; tests?: string; rules?: Rule[]; check?: SqlCheck & RedisCheck & GqlCheck; before?: string; call?: string; hints: string[] } & GqlParts>
  | B<'order', { text: string; items: string[]; why: string }>
  | B<'bug', { text: string; code: string[]; rows: number[]; why: string; hint?: string }>
  | B<'explain', { text: string; points: string[]; sample: string }>
  | B<'trace', { title: string; panes: string[]; code?: string[]; frames: { lines: number[]; values: string[]; say: string; q?: Question }[] }>
  | B<'sim', { name: string; params: Record<string, any>; goal: string }>
  | B<'design', { title: string; nodes: Node[]; wires: Wire[]; choices: Choice[]; cases: Case[]; why: string }>
  | B<'scheme', { title: string; nodes: Node[]; wires: Wire[]; why: string }>
  | B<'lanes', { title: string; from: number; to: number; unit: string; keys: { kind: string; text: string }[]; lanes: { name: string; parts: { kind: string; from: number; to: number; text: string }[] }[]; why: string }>
  | B<'asked', { list: { q: string; a: string }[] }>
  | B<'note', { title: string; text: string }>
  | B<'sources', { list: Source[] }>;
export interface Step { id: string; title: string; blocks: Block[] }
export interface Lesson { id: string; title: string; about: string; min: number; steps: Step[] }
export interface Ready { min: number; about: string; steps: { id: string; title: string; need: string[]; quiz: boolean }[] }
export interface Chapter { id: string; title: string; hook: string; ready?: Ready }
export interface Track { id: string; title: string; about: string; chapters: Chapter[] }
export interface Term { id: string; title: string; en: string; html: string }

export interface Lab { id: string; track: string; title: string; hook: string; min: number; docker: boolean }

export const course = raw.course as unknown as Track[];
export const terms = raw.terms as Record<string, Term>;
export const labs = raw.labs as Lab[];
export const probes = raw.probes as { track: string; chapter: string }[];
export const loadProbes = async () => (await import('./generated/check.json')).default as unknown as { track: string; chapter: string; q: Question }[];
const papers = import.meta.glob<{ default: { html: string } }>('./generated/labs/*.json');
export const loadLab = async (id: string) => (await papers[`./generated/labs/${id}.json`]?.())?.default;
export const chapters = course.flatMap((t) => t.chapters.map((c) => ({ ...c, track: t })));
export const chapterById = new Map(chapters.map((c) => [c.id, c]));
const files = import.meta.glob<{ default: Lesson }>('./generated/lessons/*.json');
export const loadLesson = async (id: string): Promise<Lesson | undefined> => (await files[`./generated/lessons/${id}.json`]?.())?.default;
