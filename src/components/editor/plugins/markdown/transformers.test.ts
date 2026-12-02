import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { describe, test } from "node:test";

import {
  $createHorizontalRuleNode,
  $isHorizontalRuleNode,
} from "@lexical/extension";
import { createHeadlessEditor } from "@lexical/headless";
import { createEmptyHistoryState, registerHistory } from "@lexical/history";
import { $isListItemNode, $isListNode } from "@lexical/list";
import type { ElementTransformer } from "@lexical/markdown";
import {
  $convertFromMarkdownString,
  $convertToMarkdownString,
} from "@lexical/markdown";
import { $isTableNode } from "@lexical/table";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isParagraphNode,
  UNDO_COMMAND,
} from "lexical";
import type { ElementNode } from "lexical";

import { createEditorConfig } from "../../core/config";
import { $createWeblinkNode } from "../../core/nodes/weblink/node";
import {
  $replaceWithHorizontalRule,
  BUILTIN_MARKDOWN_TRANSFORMERS,
  CHECK_LIST_MARKDOWN_TRANSFORMER,
  HORIZONTAL_RULE_MARKDOWN_TRANSFORMER,
} from "./transformers";

const createTestEditor = () => {
  const config = createEditorConfig({
    editable: true,
    featureNodes: [],
  });
  return createHeadlessEditor({
    editable: config.editable,
    namespace: config.namespace,
    nodes: config.nodes,
    onError: (error) => {
      throw error;
    },
    theme: config.theme,
  });
};

const hrTransformer = () =>
  HORIZONTAL_RULE_MARKDOWN_TRANSFORMER as ElementTransformer;

const hierarchy = (editor: ReturnType<typeof createTestEditor>) => {
  let result = "";
  editor.getEditorState().read(() => {
    result = $getRoot()
      .getChildren()
      .map((child) => `${child.getType()}:${child.getTextContent()}`)
      .join("|");
  });
  return result;
};

describe("Horizontal rule markdown transformer", () => {
  test("is part of the always-on transformer set", () => {
    strictEqual(
      BUILTIN_MARKDOWN_TRANSFORMERS.includes(
        HORIZONTAL_RULE_MARKDOWN_TRANSFORMER
      ),
      true
    );
  });

  test("exports a horizontal rule node to a divider", async () => {
    const editor = createTestEditor();
    let result = "";
    await editor.update(() => {
      const node = $createHorizontalRuleNode();
      result = hrTransformer().export?.(node, () => "") as string;
    });
    strictEqual(result, "---");
  });

  test("only matches a bare triple dash with an optional trailing space", () => {
    const { regExp } = hrTransformer();
    strictEqual(regExp.test("---"), true);
    strictEqual(regExp.test("--- "), true);
    strictEqual(regExp.test("texto ---"), false);
    strictEqual(regExp.test("----"), false);
    strictEqual(regExp.test("---- "), false);
    strictEqual(regExp.test("---  "), false);
    strictEqual(regExp.test("---x"), false);
    strictEqual(regExp.test(" ---"), false);
  });

  test("imports a bare divider line into a horizontal rule node", async () => {
    const editor = createTestEditor();
    await editor.update(() => {
      $convertFromMarkdownString("---", [...BUILTIN_MARKDOWN_TRANSFORMERS]);
    });
    editor.getEditorState().read(() => {
      const children = $getRoot().getChildren();
      strictEqual(children.length, 1);
      strictEqual($isHorizontalRuleNode(children[0]), true);
    });
  });

  test("keeps surrounding text untouched on import", async () => {
    const editor = createTestEditor();
    await editor.update(() => {
      $convertFromMarkdownString("texto ---\n\n----", [
        ...BUILTIN_MARKDOWN_TRANSFORMERS,
      ]);
    });
    strictEqual(hierarchy(editor).includes("horizontalrule:"), false);
  });

  test("inserts a selectable paragraph after the rule on a shortcut", async () => {
    const editor = createTestEditor();
    await editor.update(() => {
      const root = $getRoot();
      const paragraph = $createParagraphNode();
      paragraph.append($createTextNode("---"));
      root.append(paragraph);

      $replaceWithHorizontalRule(paragraph, true);
    });
    editor.getEditorState().read(() => {
      const children = $getRoot().getChildren();
      strictEqual(children.length, 2);
      strictEqual($isHorizontalRuleNode(children[0]), true);
      strictEqual($isParagraphNode(children[1]), true);
      strictEqual(children[1]?.getTextContent(), "");
    });
  });

  test("does not add a trailing paragraph on import", async () => {
    const editor = createTestEditor();
    await editor.update(() => {
      const root = $getRoot();
      const paragraph = $createParagraphNode();
      paragraph.append($createTextNode("---"));
      root.append(paragraph);

      $replaceWithHorizontalRule(paragraph, false);
    });
    editor.getEditorState().read(() => {
      const children = $getRoot().getChildren();
      strictEqual(children.length, 1);
      strictEqual($isHorizontalRuleNode(children[0]), true);
    });
  });

  test("undo restores the source paragraph", async () => {
    const editor = createTestEditor();
    let tick = 0;
    const dateNow = () => (tick += 1000);
    registerHistory(editor, createEmptyHistoryState(), 100, dateNow);

    await editor.update(() => {
      const root = $getRoot();
      const paragraph = $createParagraphNode();
      paragraph.append($createTextNode("---"));
      root.append(paragraph);
    });

    await editor.update(() => {
      const firstChild = $getRoot().getFirstChild();
      if (!firstChild) {
        return;
      }
      $replaceWithHorizontalRule(firstChild as ElementNode, true);
    });

    editor.getEditorState().read(() => {
      const children = $getRoot().getChildren();
      strictEqual(children.length, 2);
      strictEqual($isHorizontalRuleNode(children[0]), true);
      strictEqual($isParagraphNode(children[1]), true);
    });

    editor.dispatchCommand(UNDO_COMMAND, undefined);
    await editor.update(() => {
      // Flush the history restore before reading the editor state.
    });

    editor.getEditorState().read(() => {
      const children = $getRoot().getChildren();
      strictEqual(children.length, 1);
      strictEqual($isParagraphNode(children[0]), true);
      strictEqual(children[0]?.getTextContent(), "---");
    });
  });
});

describe("Table and Weblink markdown transformers", () => {
  test("round-trips markdown tables containing escaped pipes", async () => {
    const editor = createTestEditor();
    const markdown = [
      "| Expr | Result |",
      "| --- | --- |",
      "| a \\| b | ok |",
    ].join("\n");

    await editor.update(() => {
      $convertFromMarkdownString(markdown, [...BUILTIN_MARKDOWN_TRANSFORMERS]);
    });

    let exported = "";
    editor.getEditorState().read(() => {
      const first = $getRoot().getFirstChild();
      strictEqual($isTableNode(first), true);
      strictEqual(first?.getTextContent().includes("a | b"), true);
      exported = $convertToMarkdownString([...BUILTIN_MARKDOWN_TRANSFORMERS]);
    });

    strictEqual(exported.includes("a \\| b"), true);
  });

  test("exports inline and block weblink nodes as markdown links", async () => {
    const editor = createTestEditor();

    await editor.update(() => {
      const root = $getRoot();
      const paragraph = $createParagraphNode();
      paragraph.append(
        $createTextNode("See "),
        $createWeblinkNode({
          format: "inline",
          title: "Pytah Docs",
          url: "https://pytah.dev/docs",
        })
      );
      root.append(
        paragraph,
        $createWeblinkNode({
          format: "wide",
          title: "Lexical",
          url: "https://lexical.dev",
        })
      );
    });

    const markdown = editor
      .getEditorState()
      .read(() => $convertToMarkdownString([...BUILTIN_MARKDOWN_TRANSFORMERS]));

    strictEqual(
      markdown.includes("[Pytah Docs](https://pytah.dev/docs)"),
      true
    );
    strictEqual(markdown.includes("[Lexical](https://lexical.dev)"), true);
  });
});

describe("Checklist markdown transformer", () => {
  test("is part of the always-on transformer set", () => {
    strictEqual(
      BUILTIN_MARKDOWN_TRANSFORMERS.includes(CHECK_LIST_MARKDOWN_TRANSFORMER),
      true
    );
  });

  test("imports uppercase GFM task items (- [X]) as checked", async () => {
    const editor = createTestEditor();
    const markdown = [
      "- [ ] Open",
      "- [X] Uppercase done",
      "- [x] Lowercase done",
    ].join("\n");

    await editor.update(() => {
      $convertFromMarkdownString(markdown, [...BUILTIN_MARKDOWN_TRANSFORMERS]);
    });

    const items: { checked: boolean | undefined; text: string }[] = [];
    let exported = "";
    editor.getEditorState().read(() => {
      const first = $getRoot().getFirstChild();
      strictEqual($isListNode(first), true);
      if ($isListNode(first)) {
        for (const child of first.getChildren()) {
          if ($isListItemNode(child)) {
            items.push({
              checked: child.getChecked(),
              text: child.getTextContent(),
            });
          }
        }
      }
      exported = $convertToMarkdownString([...BUILTIN_MARKDOWN_TRANSFORMERS]);
    });

    deepStrictEqual(items, [
      { checked: false, text: "Open" },
      { checked: true, text: "Uppercase done" },
      { checked: true, text: "Lowercase done" },
    ]);
    strictEqual(
      exported,
      ["- [ ] Open", "- [x] Uppercase done", "- [x] Lowercase done"].join("\n")
    );
  });

  test("preserves alternate markers and nested indentation for uppercase task items", async () => {
    const editor = createTestEditor();

    await editor.update(() => {
      $convertFromMarkdownString("* [X] Starred task", [
        ...BUILTIN_MARKDOWN_TRANSFORMERS,
      ]);
    });

    const starredExport = editor
      .getEditorState()
      .read(() => $convertToMarkdownString([...BUILTIN_MARKDOWN_TRANSFORMERS]));
    strictEqual(starredExport, "* [x] Starred task");

    const nestedMarkdown = ["- [X] Parent task", "    - [X] Nested task"].join(
      "\n"
    );

    await editor.update(() => {
      $convertFromMarkdownString(nestedMarkdown, [
        ...BUILTIN_MARKDOWN_TRANSFORMERS,
      ]);
    });

    const nestedExport = editor
      .getEditorState()
      .read(() => $convertToMarkdownString([...BUILTIN_MARKDOWN_TRANSFORMERS]));

    strictEqual(
      nestedExport,
      ["- [x] Parent task", "    - [x] Nested task"].join("\n")
    );
  });

  test("handles uppercase [X] on live shortcut replacement", async () => {
    const editor = createTestEditor();

    await editor.update(() => {
      const root = $getRoot();
      const paragraph = $createParagraphNode();
      const text = $createTextNode("Shipped");
      paragraph.append(text);
      root.append(paragraph);

      const match = "- [X] ".match(CHECK_LIST_MARKDOWN_TRANSFORMER.regExp);
      strictEqual(match !== null, true);
      if (match) {
        CHECK_LIST_MARKDOWN_TRANSFORMER.replace(
          paragraph,
          [text],
          match,
          false
        );
      }
    });

    editor.getEditorState().read(() => {
      const list = $getRoot().getFirstChild();
      strictEqual($isListNode(list), true);
      if ($isListNode(list)) {
        const item = list.getFirstChild();
        strictEqual($isListItemNode(item), true);
        if ($isListItemNode(item)) {
          strictEqual(item.getChecked(), true);
          strictEqual(item.getTextContent(), "Shipped");
        }
      }
    });
  });
});
