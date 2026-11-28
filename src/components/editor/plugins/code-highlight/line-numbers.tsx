"use client";

import { CodeNode } from "@lexical/code";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $nodesOfType } from "lexical";
import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useResolvedTheme } from "@/components/theme-context";
import { cn } from "@/lib/utils";

import { CodeGutterHostContext } from "./gutter-host";
import { useCodeBlockTheme } from "./theme-context";
import {
  DEFAULT_CODE_BLOCK_THEME_FAMILY,
  getCodeBlockGutterColor,
  resolveCodeBlockThemeId,
} from "./themes/registry";

interface CodeGutter {
  key: string;
  left: number;
  lineHeight: number;
  lines: number;
  paddingTop: number;
  top: number;
  width: string;
}

interface PendingCodeBlock {
  basePaddingLeft: string;
  element: HTMLElement;
  key: string;
  lines: number;
  width: string;
}

const GUTTER_GAP = 8;
const GUTTER_LEFT_INSET = 16;

const sameGutters = (left: CodeGutter[], right: CodeGutter[]): boolean => {
  if (left.length !== right.length) {
    return false;
  }
  return left.every((gutter, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      gutter.key === other.key &&
      gutter.left === other.left &&
      gutter.lineHeight === other.lineHeight &&
      gutter.lines === other.lines &&
      gutter.paddingTop === other.paddingTop &&
      gutter.top === other.top &&
      gutter.width === other.width
    );
  });
};

const restoreCodePadding = (elements: ReadonlySet<HTMLElement>): void => {
  for (const element of elements) {
    element.style.paddingLeft = element.dataset.codeGutterBase ?? "";
    delete element.dataset.codeGutterBase;
    delete element.dataset.codeGutterDensity;
  }
};

/**
 * Line-number gutter overlay for editor code blocks (including code blocks
 * nested inside callouts, collapsibles, layouts, or tables). Applies every
 * `paddingLeft` write before reading `getBoundingClientRect` so DOM style
 * resets from `CodeNode.updateDOM` (e.g. light/dark theme switches) never
 * leave `hostRect` or block offsets measured against pre-gutter geometry.
 */
export function CodeLineNumbersPlugin({ className }: { className?: string }) {
  const [editor] = useLexicalComposerContext();
  const host = useContext(CodeGutterHostContext);
  const themeContext = useCodeBlockTheme();
  const resolvedTheme = useResolvedTheme();
  const themeFamily = themeContext?.family ?? DEFAULT_CODE_BLOCK_THEME_FAMILY;
  const themeKey = `${themeFamily}:${resolvedTheme}`;
  const gutterColor = getCodeBlockGutterColor(
    resolveCodeBlockThemeId(themeFamily, resolvedTheme)
  );
  const [gutters, setGutters] = useState<CodeGutter[]>([]);
  const touchedElements = useRef(new Set<HTMLElement>());
  const scheduleCollectRef = useRef<(() => void) | null>(null);
  const lastThemeKeyRef = useRef(themeKey);

  useEffect(() => {
    let frameId: number | null = null;

    const collect = (): void => {
      if (!host) {
        return;
      }

      const activeDensity =
        host.closest<HTMLElement>("[data-density]")?.dataset.density ?? "";
      const codeBlocks: { element: HTMLElement; key: string; lines: number }[] =
        [];

      editor.getEditorState().read(() => {
        for (const node of $nodesOfType(CodeNode)) {
          const key = node.getKey();
          const element = editor.getElementByKey(key);
          if (!(element instanceof HTMLElement)) {
            continue;
          }
          codeBlocks.push({
            element,
            key,
            lines: node.getTextContent().split("\n").length,
          });
        }
      });

      // Prune detached or deleted code blocks so touchedElements never leaks.
      const activeElements = new Set(codeBlocks.map((item) => item.element));
      for (const element of touchedElements.current) {
        if (!activeElements.has(element)) {
          touchedElements.current.delete(element);
        }
      }

      // Reset cached base padding if density changed before measuring.
      for (const { element } of codeBlocks) {
        if (
          element.dataset.codeGutterBase !== undefined &&
          element.dataset.codeGutterDensity !== activeDensity
        ) {
          element.style.paddingLeft = "";
          delete element.dataset.codeGutterBase;
          delete element.dataset.codeGutterDensity;
        }
      }

      // Phase 1: resolve base padding for uncached blocks (before gutter writes).
      const pending: PendingCodeBlock[] = [];
      for (const { element, key, lines } of codeBlocks) {
        const basePaddingLeft =
          element.dataset.codeGutterBase ??
          window.getComputedStyle(element).paddingLeft;
        pending.push({
          basePaddingLeft,
          element,
          key,
          lines,
          width: `${String(lines).length}ch`,
        });
      }

      // Phase 2: batch all DOM style writes BEFORE any geometry reads so
      // restoring `paddingLeft` (e.g. after `CodeNode.updateDOM` overwrites
      // `style` on theme switches) settles wrapping/scrollbars before measuring.
      for (const item of pending) {
        const { basePaddingLeft, element, width } = item;
        if (element.dataset.codeGutterBase !== basePaddingLeft) {
          element.dataset.codeGutterBase = basePaddingLeft;
        }
        element.dataset.codeGutterDensity = activeDensity;
        const nextPaddingLeft = `calc(${basePaddingLeft} + ${width} + ${GUTTER_LEFT_INSET + GUTTER_GAP}px)`;
        if (element.style.paddingLeft !== nextPaddingLeft) {
          element.style.paddingLeft = nextPaddingLeft;
        }
        touchedElements.current.add(element);
      }

      // Phase 3: batch all post-write layout reads against a fresh `hostRect`.
      const hostRect = host.getBoundingClientRect();
      const next: CodeGutter[] = [];
      for (const { element, key, lines, width } of pending) {
        const computed = window.getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        next.push({
          key,
          left: rect.left - hostRect.left + GUTTER_LEFT_INSET,
          lineHeight: Number.parseFloat(computed.lineHeight) || 32,
          lines,
          paddingTop: Number.parseFloat(computed.paddingTop) || 0,
          top: rect.top - hostRect.top,
          width,
        });
      }

      setGutters((previous) => (sameGutters(previous, next) ? previous : next));
    };

    const scheduleCollect = (): void => {
      if (frameId !== null) {
        return;
      }
      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        collect();
      });
    };

    scheduleCollectRef.current = scheduleCollect;
    collect();
    const unregister = editor.registerUpdateListener(scheduleCollect);
    const observer = new ResizeObserver(scheduleCollect);
    if (host) {
      observer.observe(host);
    }
    const touched = touchedElements.current;
    return () => {
      scheduleCollectRef.current = null;
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
        frameId = null;
      }
      unregister();
      observer.disconnect();
      restoreCodePadding(touched);
      touched.clear();
    };
  }, [editor, host]);

  // Re-collect when light/dark mode or code-block theme family flips so
  // `CodeNode.updateDOM` style rewrites restore padding and gutter geometry.
  useEffect(() => {
    if (lastThemeKeyRef.current === themeKey) {
      return;
    }
    lastThemeKeyRef.current = themeKey;
    scheduleCollectRef.current?.();
  }, [themeKey]);

  if (!host) {
    return null;
  }

  return createPortal(
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 z-10 select-none",
        className
      )}
    >
      {gutters.map((gutter) => (
        <div
          className="absolute font-mono text-sm"
          data-code-gutter={gutter.key}
          key={gutter.key}
          style={{
            left: gutter.left,
            top: gutter.top + gutter.paddingTop,
            width: gutter.width,
          }}
        >
          {Array.from({ length: gutter.lines }, (_, index) => (
            <span
              className="block text-right text-muted-foreground/60"
              key={`${gutter.key}:${index}`}
              style={{
                height: gutter.lineHeight,
                lineHeight: `${gutter.lineHeight}px`,
                ...(gutterColor === undefined ? null : { color: gutterColor }),
              }}
            >
              {index + 1}
            </span>
          ))}
        </div>
      ))}
    </div>,
    host
  );
}
