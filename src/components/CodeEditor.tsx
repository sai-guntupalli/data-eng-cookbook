import { useEffect, useRef } from 'react';
import { EditorState, Prec } from '@codemirror/state';
import { EditorView, basicSetup } from 'codemirror';
import { keymap } from '@codemirror/view';
import { sql } from '@codemirror/lang-sql';
import { python } from '@codemirror/lang-python';
import { oneDark } from '@codemirror/theme-one-dark';
import type { ThemeMode } from '../storage/themeStore';

interface CodeEditorProps {
  value: string;
  onChange: (next: string) => void;
  language: 'sql' | 'python';
  theme: ThemeMode;
  ariaLabel?: string;
  height?: number;
  onRun?: () => void;
  onCheckTests?: () => void;
}

const sizingTheme = EditorView.theme({
  '&': {
    width: '100%',
    maxWidth: '100%',
    height: '100%',
    minHeight: '200px',
    fontSize: '12.5px',
  },
  '.cm-scroller': {
    overflow: 'auto',
    WebkitOverflowScrolling: 'touch',
    touchAction: 'pan-x pan-y',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  },
  '.cm-content': {
    padding: '10px 0',
  },
  '&.cm-focused': {
    outline: 'none',
  },
});

const lightTheme = EditorView.theme({
  '&': {
    backgroundColor: 'var(--bg-code)',
    color: 'var(--text-primary)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--bg-subtle)',
    color: 'var(--text-muted)',
    borderRight: '1px solid var(--border-subtle)',
  },
});

export function CodeEditor({
  value,
  onChange,
  language,
  theme,
  ariaLabel = 'Code editor',
  height = 360,
  onRun,
  onCheckTests,
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onRunRef = useRef(onRun);
  const onCheckTestsRef = useRef(onCheckTests);
  onChangeRef.current = onChange;
  onRunRef.current = onRun;
  onCheckTestsRef.current = onCheckTests;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const shortcuts = Prec.highest(
      keymap.of([
        {
          key: 'Mod-Enter',
          run: () => {
            if (onRunRef.current) {
              onRunRef.current();
              return true;
            }
            return false;
          },
        },
        {
          key: 'Mod-Shift-Enter',
          run: () => {
            if (onCheckTestsRef.current) {
              onCheckTestsRef.current();
              return true;
            }
            return false;
          },
        },
      ]),
    );

    const extensions = [
      shortcuts,
      basicSetup,
      language === 'sql' ? sql() : python(),
      theme === 'dark' ? oneDark : lightTheme,
      sizingTheme,
      EditorView.contentAttributes.of({ 'aria-label': ariaLabel }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          onChangeRef.current(update.state.doc.toString());
        }
      }),
    ];

    const state = EditorState.create({
      doc: value,
      extensions,
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Recreate editor cleanly when language or theme changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, theme, ariaLabel]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  return (
    <div
      ref={hostRef}
      className="w-full min-w-0 max-w-full overflow-hidden"
      style={{ height: `${height}px` }}
      data-testid="code-editor"
    />
  );
}
