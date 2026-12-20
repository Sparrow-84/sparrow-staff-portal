import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/core';
import { NOTE_TASK_HREF_PREFIX } from '@/lib/noteTasks';

// Turns lines in a notes field into tasks. Works with both kinds of editor in the
// app: the plain rich-text fields (Prep/Live notes, Notepad) and the shared
// Tiptap editor (Shared notes).
//   • Highlight text → a small "+ Task" button appears above it.
//   • Or type /task at the end of a line.
// Either way the line is handed to onCapture and a "✓ Task" tag is added at the
// end of that line, linking (href="#notetask-<key>") to the task-to-be.
// Clicking any "✓ Task" tag calls onTagClick(key).

type TiptapElement = HTMLElement & { editor?: Editor };

const BLOCK_SELECTOR = 'p, li, h1, h2, h3, h4, blockquote, div';

function editableRoot(node: Node | null): HTMLElement | null {
  const el = node instanceof HTMLElement ? node : node?.parentElement ?? null;
  return (el?.closest('[contenteditable="true"]') as HTMLElement | null) ?? null;
}

function tiptapEditor(root: HTMLElement | null): Editor | null {
  return ((root as TiptapElement | null)?.editor as Editor | undefined) ?? null;
}

/** The line (block) the caret/selection end is in, inside a plain contentEditable. */
function blockFor(node: Node | null, root: HTMLElement): HTMLElement {
  let el = node instanceof HTMLElement ? node : node?.parentElement ?? null;
  while (el && el !== root) {
    if (el.matches(BLOCK_SELECTOR) && el.parentElement && root.contains(el.parentElement)) {
      // Prefer the innermost block that's a real line (p/li/div).
      return el;
    }
    el = el.parentElement;
  }
  return root;
}

function tagHtml(key: string): string {
  return ` <a href="${NOTE_TASK_HREF_PREFIX}${key}">✓ Task</a>&nbsp;`;
}

/** Adds the "✓ Task" tag at the end of the selection's line. */
function insertTag(root: HTMLElement, key: string) {
  const editor = tiptapEditor(root);
  if (editor) {
    const end = editor.state.selection.$to.end();
    editor.chain().focus().insertContentAt(end, ` <a href="${NOTE_TASK_HREF_PREFIX}${key}">✓ Task</a> `).run();
    return;
  }
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const block = blockFor(sel.getRangeAt(0).endContainer, root);
  const range = document.createRange();
  range.selectNodeContents(block);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
  root.focus();
  document.execCommand('insertHTML', false, tagHtml(key));
}

function selectedText(root: HTMLElement): string {
  const editor = tiptapEditor(root);
  if (editor) {
    const { from, to } = editor.state.selection;
    return editor.state.doc.textBetween(from, to, ' ');
  }
  return window.getSelection()?.toString() ?? '';
}

export function NoteTaskCapture({
  containerRef,
  enabled = true,
  canCapture = true,
  onCapture,
  onTagClick,
}: {
  containerRef: RefObject<HTMLElement | null>;
  enabled?: boolean;
  /** False = only make existing "✓ Task" tags clickable (no + Task button, no /task). */
  canCapture?: boolean;
  /** A line was captured. `key` will be the draft id / the task's origin key. */
  onCapture: (key: string, text: string) => void;
  onTagClick: (key: string) => void;
}) {
  const [btn, setBtn] = useState<{ x: number; y: number } | null>(null);
  const onCaptureRef = useRef(onCapture);
  const onTagClickRef = useRef(onTagClick);
  onCaptureRef.current = onCapture;
  onTagClickRef.current = onTagClick;
  const canCaptureRef = useRef(canCapture);
  canCaptureRef.current = canCapture;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !enabled) return;

    function refreshButton() {
      if (!canCaptureRef.current) {
        setBtn(null);
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !container!.contains(sel.anchorNode)) {
        setBtn(null);
        return;
      }
      if (!editableRoot(sel.anchorNode)) {
        setBtn(null);
        return;
      }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect.width && !rect.height) {
        setBtn(null);
        return;
      }
      setBtn({ x: rect.left + rect.width / 2, y: Math.max(8, rect.top - 40) });
    }

    // "/task" typed at the end of a line.
    function onInput(e: Event) {
      if (!canCaptureRef.current) return;
      const root = editableRoot(e.target as Node);
      if (!root) return;
      const editor = tiptapEditor(root);
      if (editor) {
        const { $from } = editor.state.selection;
        const text = $from.parent.textContent;
        const m = text.match(/\/task\s*$/i);
        if (!m || m.index === undefined) return;
        const start = $from.start() + m.index;
        editor.chain().deleteRange({ from: start, to: $from.start() + text.length }).run();
        const line = editor.state.selection.$from.parent.textContent.replace(/✓ Task/g, '').trim();
        if (!line) return;
        const key = crypto.randomUUID();
        insertTag(root, key);
        onCaptureRef.current(key, line);
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return;
      const block = blockFor(sel.anchorNode, root);
      const text = block.textContent ?? '';
      const m = text.match(/\/task\s*$/i);
      if (!m) return;
      // Remove "/task" (and any trailing spaces) just before the caret.
      for (let i = 0; i < m[0].length; i++) sel.modify('extend', 'backward', 'character');
      document.execCommand('delete');
      const line = (block.textContent ?? '').replace(/✓ Task/g, '').trim();
      if (!line) return;
      const key = crypto.randomUUID();
      insertTag(root, key);
      onCaptureRef.current(key, line);
    }

    // Clicking a "✓ Task" tag (capture phase, so the editor never treats it as a link).
    function onClick(e: MouseEvent) {
      const a = (e.target as HTMLElement | null)?.closest?.(`a[href^="${NOTE_TASK_HREF_PREFIX}"]`) as HTMLAnchorElement | null;
      if (!a) return;
      e.preventDefault();
      e.stopPropagation();
      onTagClickRef.current(a.getAttribute('href')!.slice(NOTE_TASK_HREF_PREFIX.length));
    }

    container.addEventListener('mouseup', refreshButton);
    container.addEventListener('keyup', refreshButton);
    container.addEventListener('input', onInput);
    container.addEventListener('click', onClick, true);
    const onScroll = () => setBtn(null);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      container.removeEventListener('mouseup', refreshButton);
      container.removeEventListener('keyup', refreshButton);
      container.removeEventListener('input', onInput);
      container.removeEventListener('click', onClick, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [containerRef, enabled]);

  function captureSelection() {
    const sel = window.getSelection();
    const root = editableRoot(sel?.anchorNode ?? null);
    if (!root) return;
    const text = selectedText(root).replace(/✓ Task/g, '').trim();
    if (!text) return;
    const key = crypto.randomUUID();
    insertTag(root, key);
    setBtn(null);
    onCaptureRef.current(key, text);
  }

  if (!btn) return null;
  return createPortal(
    <button
      type="button"
      // mousedown, not click: keeps the text selection alive until we read it.
      onMouseDown={(e) => {
        e.preventDefault();
        captureSelection();
      }}
      style={{ left: btn.x, top: btn.y }}
      className="fixed z-[70] -translate-x-1/2 rounded-lg bg-sparrow-ink px-3 py-1.5 text-xs font-semibold text-white shadow-lg hover:bg-sparrow-green dark:bg-sparrow-dark-surface2"
    >
      + Task
    </button>,
    document.body,
  );
}
