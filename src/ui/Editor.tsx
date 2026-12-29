import { useEffect, useRef } from 'react';
import { EditorState, Prec } from '@codemirror/state';
import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { StreamLanguage, bracketMatching, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap, autocompletion, completeAnyWord, completionKeymap } from '@codemirror/autocomplete';
import { csharp } from '@codemirror/legacy-modes/mode/clike';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { PostgreSQL, sql } from '@codemirror/lang-sql';
import { setDiagnostics } from '@codemirror/lint';
import { classHighlighter } from '@lezer/highlight';
import type { Lang } from '../content';
import { gqlMode } from '../engines/gql.mode';
import { redisMode } from '../engines/redis.mode';

export interface Mark { line: number; col: number; endLine: number; endCol: number; error: boolean; message: string }
const theme = EditorView.theme({
  '&': { fontSize: '0.875rem', backgroundColor: 'transparent', color: 'var(--ink)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.6', fontVariantLigatures: 'none', maxHeight: '32rem' },
  '.cm-gutters': { backgroundColor: 'var(--sheet)', color: 'var(--ink-3)', border: 'none' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'transparent' },
  '&.cm-focused .cm-activeLine, &.cm-focused .cm-activeLineGutter': { backgroundColor: 'var(--hover)' },
  '.cm-cursor': { borderLeftColor: 'var(--ink)', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'var(--select) !important' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--select)', color: 'inherit' },
  '.cm-tooltip': { backgroundColor: 'var(--sheet)', color: 'var(--ink)', border: '1px solid var(--line)', borderRadius: '6px' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--select)', color: 'var(--ink)' },
  '.cm-content': { padding: '0.75rem 0' },
});

export function Editor({ lang, value, onChange, onRun, marks, label, readOnly }: { lang: Lang; value: string; onChange?: (v: string) => void; onRun?: () => void; marks?: Mark[]; label: string; readOnly?: boolean }) {
  const host = useRef<HTMLDivElement>(null), view = useRef<EditorView>(null), cb = useRef({ onChange, onRun });
  cb.current = { onChange, onRun };
  useEffect(() => {
    const v = new EditorView({ parent: host.current!, state: EditorState.create({ doc: value, extensions: [
      Prec.highest(keymap.of([{ key: 'Mod-Enter', run: () => { cb.current.onRun?.(); return !!cb.current.onRun; } }])),
      lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(), history(), drawSelection(), indentOnInput(), bracketMatching(), closeBrackets(),
      autocompletion({ activateOnTypingDelay: 200 }), EditorState.languageData.of(() => [{ autocomplete: completeAnyWord }]),
      // Escape, затем Tab уводит фокус из редактора: так работает стандартная связка CodeMirror
      keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap, indentWithTab]),
      lang === 'sql' ? sql({ dialect: PostgreSQL }) : StreamLanguage.define(lang === 'cs' ? csharp : lang === 'lua' ? lua : lang === 'gql' || lang === 'sdl' ? gqlMode : redisMode), indentUnit.of(lang === 'cs' ? '    ' : '  '), EditorState.tabSize.of(4),
      syntaxHighlighting(classHighlighter), theme, EditorState.readOnly.of(!!readOnly), EditorView.editable.of(!readOnly),
      EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off' }),
      EditorView.updateListener.of((u) => { if (u.docChanged) cb.current.onChange?.(u.state.doc.toString()); }),
    ] }) });
    view.current = v;
    return () => v.destroy();
    // редактор создаётся один раз, дальше синхронизируем значение
  }, []);
  useEffect(() => { const v = view.current!; if (v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } }); }, [value]);
  useEffect(() => {
    const v = view.current!, doc = v.state.doc;
    const at = (line: number, col: number) => { const l = doc.line(Math.min(Math.max(line, 1), doc.lines)); return Math.min(l.from + Math.max(0, col - 1), l.to); };
    v.dispatch(setDiagnostics(v.state, (marks ?? []).map((m) => { const from = at(m.line, m.col), to = Math.max(from, at(m.endLine, m.endCol)); return { from: from === to && from > 0 ? from - 1 : from, to, severity: m.error ? 'error' as const : 'warning' as const, message: m.message }; })));
  }, [marks]);
  return <div className="editor" ref={host} />;
}
