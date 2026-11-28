import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { after, describe, test } from "node:test";

import { GlobalRegistrator } from "@happy-dom/global-registrator";

// DOM globals must exist before React and Lexical evaluate their
// CAN_USE_DOM checks, so this file registers happy-dom up front and imports
// the browser-dependent modules dynamically afterwards.
GlobalRegistrator.register();
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { LexicalComposer } = await import("@lexical/react/LexicalComposer");
const { ContentEditable } =
  await import("@lexical/react/LexicalContentEditable");
const { LexicalErrorBoundary } =
  await import("@lexical/react/LexicalErrorBoundary");
const { RichTextPlugin } = await import("@lexical/react/LexicalRichTextPlugin");
const { $createCodeNode } = await import("@lexical/code");
const { $createParagraphNode, $createTextNode, $getRoot } =
  await import("lexical");
const { createEditorConfig } = await import("../../core/config");
const { ThemeContext } = await import("@/components/theme-context");
const { CodeGutterHostContext } = await import("./gutter-host");
const { CodeLineNumbersPlugin } = await import("./line-numbers");

after(() => {
  GlobalRegistrator.unregister();
});

const themeContextValue = {
  resolvedTheme: "light",
  setTheme: () => {},
  theme: "light",
} as const;

const renderWithCode = async (codeText: string) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const config = createEditorConfig({
    editable: true,
    editorState: () => {
      $getRoot().append($createParagraphNode());
      const code = $createCodeNode("tsx");
      code.append($createTextNode(codeText));
      $getRoot().append(code);
    },
    featureNodes: [],
  });

  // Mirrors the composition surface: a positioned wrapper owns the
  // gutter host element, shared through context.
  const Harness = () => {
    const [host, setHost] = useState<HTMLElement | null>(null);
    return createElement(
      ThemeContext.Provider,
      { value: themeContextValue },
      createElement(
        LexicalComposer,
        { initialConfig: config },
        createElement(
          "div",
          { style: { position: "relative" } },
          createElement(RichTextPlugin, {
            ErrorBoundary: LexicalErrorBoundary,
            contentEditable: createElement(ContentEditable),
          }),
          createElement("div", { ref: setHost }),
          createElement(
            CodeGutterHostContext.Provider,
            { value: host },
            createElement(CodeLineNumbersPlugin)
          )
        )
      )
    );
  };

  await act(() => {
    root.render(createElement(Harness));
  });

  return { container, root };
};

describe("CodeLineNumbersPlugin", () => {
  test("renders one number per code line", async () => {
    const { container } = await renderWithCode("one\ntwo\nthree");
    await act(() => {});
    const gutter = container.querySelector("[data-code-gutter]");
    if (!gutter) {
      throw new Error("gutter overlay missing");
    }
    const numbers = [...gutter.querySelectorAll("span")].map(
      (span) => span.textContent
    );
    deepStrictEqual(numbers, ["1", "2", "3"]);
    if (!(gutter instanceof HTMLElement)) {
      throw new Error("gutter overlay missing");
    }
    // Three single-digit lines fit a 1ch column instead of the old
    // fixed 40px reservation.
    strictEqual(gutter.style.width, "1ch");
    strictEqual(gutter.style.left, "16px");
    const codeElement = container.querySelector("code");
    if (!(codeElement instanceof HTMLElement)) {
      throw new Error("code element missing");
    }
    strictEqual(codeElement.dataset.codeGutterBase !== undefined, true);
    strictEqual(codeElement.style.paddingLeft.includes("calc("), true);
  });

  test("single-line code renders a single number", async () => {
    const { container } = await renderWithCode("const x = 1;");
    await act(() => {});
    const gutter = container.querySelector("[data-code-gutter]");
    if (!gutter) {
      throw new Error("gutter overlay missing");
    }
    strictEqual(gutter.querySelectorAll("span").length, 1);
  });

  test("restores gutter padding before measuring rects when CodeNode style is overwritten on theme toggle", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    const config = createEditorConfig({
      editable: true,
      editorState: () => {
        $getRoot().append($createParagraphNode());
        const first = $createCodeNode("tsx");
        first.append($createTextNode("const a = 1;"));
        const second = $createCodeNode("rust");
        second.append(
          $createTextNode("use std::collections::HashMap;\nfn main() {}")
        );
        $getRoot().append(first, second);
      },
      featureNodes: [],
    });

    const Harness = ({ mode }: { mode: "light" | "dark" }) => {
      const [host, setHost] = useState<HTMLElement | null>(null);
      return createElement(
        ThemeContext.Provider,
        {
          value: {
            resolvedTheme: mode,
            setTheme: () => {},
            theme: mode,
          },
        },
        createElement(
          LexicalComposer,
          { initialConfig: config },
          createElement(
            "div",
            { style: { position: "relative" } },
            createElement(RichTextPlugin, {
              ErrorBoundary: LexicalErrorBoundary,
              contentEditable: createElement(ContentEditable),
            }),
            createElement("div", { "data-gutter-host": "", ref: setHost }),
            createElement(
              CodeGutterHostContext.Provider,
              { value: host },
              createElement(CodeLineNumbersPlugin)
            )
          )
        )
      );
    };

    await act(() => {
      root.render(createElement(Harness, { mode: "light" }));
    });
    await act(() => {});

    const codeElements = [...container.querySelectorAll("code")];
    const [firstCode, secondCode] = codeElements;
    const hostElement = container.querySelector("[data-gutter-host]");
    if (
      !(
        firstCode instanceof HTMLElement &&
        secondCode instanceof HTMLElement &&
        hostElement instanceof HTMLElement
      )
    ) {
      throw new Error("expected two code blocks and gutter host");
    }

    // Simulate layout whose second block shifts down by 32px once the first
    // block has its gutter padding restored (e.g. a wrapped line or scrollbar).
    // When CodeNode.updateDOM wipes `style`, measuring BEFORE restoring
    // `paddingLeft` would freeze the stale pre-gutter `top` (180 instead of 212).
    hostElement.getBoundingClientRect = () => new DOMRect(0, 0, 600, 500);
    firstCode.getBoundingClientRect = () =>
      new DOMRect(
        0,
        40,
        500,
        firstCode.style.paddingLeft.includes("calc(") ? 104 : 72
      );
    secondCode.getBoundingClientRect = () =>
      new DOMRect(
        0,
        firstCode.style.paddingLeft.includes("calc(") ? 212 : 180,
        500,
        104
      );

    // Simulate CodeNode.updateDOM overwriting the `style` attribute on theme flip.
    firstCode.setAttribute(
      "style",
      "background-color: #2d353b; color: #d3c6aa;"
    );
    secondCode.setAttribute(
      "style",
      "background-color: #2d353b; color: #d3c6aa;"
    );

    await act(async () => {
      root.render(createElement(Harness, { mode: "dark" }));
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });
    });

    const gutters = [...container.querySelectorAll("[data-code-gutter]")];
    const [, secondGutter] = gutters;
    if (!(secondGutter instanceof HTMLElement)) {
      throw new Error("second code gutter missing");
    }
    strictEqual(firstCode.style.paddingLeft.includes("calc("), true);
    strictEqual(secondCode.style.paddingLeft.includes("calc("), true);
    strictEqual(secondGutter.style.top, "212px");
  });
});
