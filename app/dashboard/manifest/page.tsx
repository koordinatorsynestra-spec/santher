'use client';

import { useEffect, useState } from 'react';
import {
  Command,
  EditorBubble,
  EditorBubbleItem,
  EditorCommand,
  EditorCommandEmpty,
  EditorCommandItem,
  EditorCommandList,
  EditorContent,
  EditorRoot,
  HorizontalRule,
  Placeholder,
  StarterKit,
  TaskItem,
  TaskList,
  TiptapLink,
  TiptapUnderline,
  createSuggestionItems,
  handleCommandNavigation,
  renderItems,
  useEditor,
  type JSONContent,
} from 'novel';
import { useWorkspaceStore } from '@/lib/workspace-store';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';

const STORAGE_KEY = 'sw_studio_charter_v1';

const INITIAL_CONTENT: JSONContent = {
  type: 'doc',
  content: [
    {
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text: 'I. Craft Before Velocity' }],
    },
    {
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: 'Every cut shipped under Santer Workspace adheres to disciplined visual craft. We prioritize clear silhouette staging, deliberate timing, and optical compositing that respects hand-drawn linework.',
        },
      ],
    },
    {
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text: 'II. Operational Principles' }],
    },
    {
      type: 'bulletList',
      content: [
        {
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  marks: [{ type: 'bold' }],
                  text: 'Single Source of Truth: ',
                },
                {
                  type: 'text',
                  text: 'All layout approvals, color scripts, and financial reconciliations are logged internally before Friday cut-off.',
                },
              ],
            },
          ],
        },
        {
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  marks: [{ type: 'bold' }],
                  text: 'Zero Interpolation Policy: ',
                },
                {
                  type: 'text',
                  text: 'Keyframes and in-betweens remain artist-authored across all hero sequences.',
                },
              ],
            },
          ],
        },
      ],
    },
    {
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text: 'III. Coordinator Sign-Off Checklist' }],
    },
    {
      type: 'taskList',
      content: [
        {
          type: 'taskItem',
          attrs: { checked: true },
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'Verify 24fps timing sheets and X-sheet exposure notes',
                },
              ],
            },
          ],
        },
        {
          type: 'taskItem',
          attrs: { checked: false },
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'Archive 32-bit EXR compositing passes to cold storage',
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

const suggestionItems = createSuggestionItems([
  {
    title: 'Text',
    description: 'Plain paragraph block.',
    searchTerms: ['p', 'paragraph'],
    icon: <span className="font-sans tracking-tight text-xs">T</span>,
    command: ({ editor, range }) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .toggleNode('paragraph', 'paragraph')
        .run();
    },
  },
  {
    title: 'Heading 1',
    description: 'Large section heading.',
    searchTerms: ['title', 'big', 'h1'],
    icon: <span className="font-sans tracking-tight text-xs">H1</span>,
    command: ({ editor, range }) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .setNode('heading', { level: 1 })
        .run();
    },
  },
  {
    title: 'Heading 2',
    description: 'Medium section heading.',
    searchTerms: ['subtitle', 'medium', 'h2'],
    icon: <span className="font-sans tracking-tight text-xs">H2</span>,
    command: ({ editor, range }) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .setNode('heading', { level: 2 })
        .run();
    },
  },
  {
    title: 'Heading 3',
    description: 'Small section heading.',
    searchTerms: ['small', 'h3'],
    icon: <span className="font-sans tracking-tight text-xs">H3</span>,
    command: ({ editor, range }) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .setNode('heading', { level: 3 })
        .run();
    },
  },
  {
    title: 'To-do List',
    description: 'Track tasks with checkboxes.',
    searchTerms: ['todo', 'task', 'checkbox'],
    icon: <span className="font-sans tracking-tight text-xs">[]</span>,
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleTaskList().run();
    },
  },
  {
    title: 'Bullet List',
    description: 'Create an unordered list.',
    searchTerms: ['unordered', 'list', 'bullet'],
    icon: <span className="font-sans tracking-tight text-xs">•</span>,
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleBulletList().run();
    },
  },
  {
    title: 'Numbered List',
    description: 'Create an ordered list.',
    searchTerms: ['ordered', 'number', 'list'],
    icon: <span className="font-sans tracking-tight text-xs">1.</span>,
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleOrderedList().run();
    },
  },
  {
    title: 'Quote',
    description: 'Capture a director or manifest note.',
    searchTerms: ['blockquote', 'quote'],
    icon: <span className="font-sans tracking-tight text-xs">“</span>,
    command: ({ editor, range }) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .toggleNode('paragraph', 'paragraph')
        .toggleBlockquote()
        .run();
    },
  },
  {
    title: 'Code Block',
    description: 'Monospace snippet or pipeline spec.',
    searchTerms: ['code', 'pre', 'snippet'],
    icon: <span className="font-sans tracking-tight text-xs">&lt;/&gt;</span>,
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleCodeBlock().run();
    },
  },
  {
    title: 'Divider',
    description: 'Insert a subtle horizontal rule.',
    searchTerms: ['hr', 'divider', 'line'],
    icon: <span className="font-sans tracking-tight text-xs">—</span>,
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setHorizontalRule().run();
    },
  },
]);

const slashCommand = Command.configure({
  suggestion: {
    items: () => suggestionItems,
    render: renderItems,
  },
});

const extensions = [
  StarterKit.configure({
    bulletList: {
      HTMLAttributes: {
        class: 'list-disc list-outside leading-7 ml-5 my-3 space-y-1',
      },
    },
    orderedList: {
      HTMLAttributes: {
        class: 'list-decimal list-outside leading-7 ml-5 my-3 space-y-1',
      },
    },
    listItem: {
      HTMLAttributes: {
        class: 'leading-7 text-zinc-800 dark:text-zinc-200',
      },
    },
    blockquote: {
      HTMLAttributes: {
        class:
          'border-l-2 border-zinc-400 dark:border-zinc-500 pl-4 my-4 italic text-zinc-600 dark:text-zinc-400',
      },
    },
    codeBlock: {
      HTMLAttributes: {
        class:
          'rounded-xl bg-zinc-900/5 dark:bg-white/5 border border-zinc-200/60 dark:border-white/[0.06] p-4 my-4 font-sans text-xs text-zinc-900 dark:text-zinc-100 overflow-x-auto',
      },
    },
    code: {
      HTMLAttributes: {
        class:
          'rounded bg-zinc-900/5 dark:bg-white/10 px-1.5 py-0.5 font-sans text-xs text-zinc-900 dark:text-zinc-100',
      },
    },
    horizontalRule: false,
    dropcursor: {
      color: 'var(--ink-primary)',
      width: 2,
    },
  }),
  Placeholder.configure({
    placeholder: ({ node }) => {
      if (node.type.name === 'heading') {
        return `Heading ${node.attrs.level}`;
      }
      return "Press '/' for commands...";
    },
    includeChildren: true,
  }),
  TiptapLink.configure({
    HTMLAttributes: {
      class:
        'text-zinc-900 dark:text-white underline underline-offset-4 hover:opacity-75 cursor-pointer',
    },
  }),
  TiptapUnderline,
  HorizontalRule.configure({
    HTMLAttributes: {
      class: 'my-6 border-t border-zinc-200/60 dark:border-white/[0.06]',
    },
  }),
  TaskList.configure({
    HTMLAttributes: {
      class: 'my-3 space-y-2',
    },
  }),
  TaskItem.configure({
    HTMLAttributes: {
      class: 'text-zinc-800 dark:text-zinc-200 leading-7',
    },
    nested: true,
  }),
  slashCommand,
];

function FormatBubbleMenu() {
  const { editor } = useEditor();
  if (!editor) return null;

  return (
    <EditorBubble
      tippyOptions={{ placement: 'top' }}
      className="flex w-fit items-center gap-0.5 overflow-hidden rounded-full border border-white/80 dark:border-white/10 bg-white/90 dark:bg-zinc-900/90 backdrop-blur-xl p-1 shadow-lg"
    >
      <EditorBubbleItem
        onSelect={(instance) => instance.chain().focus().toggleBold().run()}
      >
        <button
          type="button"
          className={`rounded-full px-2.5 py-1 text-xs font-semibold transition-colors ${
            editor.isActive('bold')
              ? 'bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100'
              : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-900/5 dark:hover:bg-white/10'
          }`}
        >
          B
        </button>
      </EditorBubbleItem>

      <EditorBubbleItem
        onSelect={(instance) => instance.chain().focus().toggleItalic().run()}
      >
        <button
          type="button"
          className={`rounded-full px-2.5 py-1 text-xs italic transition-colors ${
            editor.isActive('italic')
              ? 'bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100'
              : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-900/5 dark:hover:bg-white/10'
          }`}
        >
          I
        </button>
      </EditorBubbleItem>

      <EditorBubbleItem
        onSelect={(instance) =>
          instance.chain().focus().toggleUnderline().run()
        }
      >
        <button
          type="button"
          className={`rounded-full px-2.5 py-1 text-xs underline transition-colors ${
            editor.isActive('underline')
              ? 'bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100'
              : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-900/5 dark:hover:bg-white/10'
          }`}
        >
          U
        </button>
      </EditorBubbleItem>

      <EditorBubbleItem
        onSelect={(instance) => instance.chain().focus().toggleStrike().run()}
      >
        <button
          type="button"
          className={`rounded-full px-2.5 py-1 text-xs line-through transition-colors ${
            editor.isActive('strike')
              ? 'bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100'
              : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-900/5 dark:hover:bg-white/10'
          }`}
        >
          S
        </button>
      </EditorBubbleItem>

      <EditorBubbleItem
        onSelect={(instance) => instance.chain().focus().toggleCode().run()}
      >
        <button
          type="button"
          className={`rounded-full px-2.5 py-1 font-sans tracking-tight text-xs transition-colors ${
            editor.isActive('code')
              ? 'bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100'
              : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-900/5 dark:hover:bg-white/10'
          }`}
        >
          {'</>'}
        </button>
      </EditorBubbleItem>
    </EditorBubble>
  );
}

export default function StudioCharterPage() {
  const { store, submitStudioManifest } = useWorkspaceStore();
  const [initialContent, setInitialContent] = useState<JSONContent | null>(
    INITIAL_CONTENT
  );
  const [editorKey, setEditorKey] = useState(0);
  const [saveStatus, setSaveStatus] = useState<'Saved' | 'Saving...'>('Saved');

  const handleResetTemplate = () => {
    setInitialContent(INITIAL_CONTENT);
    setEditorKey((k) => k + 1);
    setSaveStatus('Saved');
  };

  return (
    <div className="pb-16 text-zinc-900 dark:text-zinc-100">
      <div className="max-w-[1600px] mx-auto px-0 py-4 md:px-6 md:py-6 space-y-5 md:space-y-6">
        {/* ================= CLEAN HEADER ================= */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <h1 className="sw-greeting text-2xl font-semibold tracking-tight">
              Manifest &amp; SOP
            </h1>
            <span className="glass-pill text-xs font-medium text-zinc-600 dark:text-zinc-300">
              {store.activeStudio}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="rounded-full bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E] px-3 py-1 text-xs font-semibold tabular-nums">
              {saveStatus} ✓
            </span>
            <GlobalCommandSearchTrigger
              showMonthSelector={false}
              periodLabel="Manifest & SOP"
              onReset={handleResetTemplate}
              resetLabel="Reset Template"
            />
          </div>
        </header>

        {/* Document Canvas */}
        <section className="mx-auto max-w-4xl glass-card p-8 sm:p-12">
          {initialContent && (
            <EditorRoot>
              <EditorContent
                key={editorKey}
                initialContent={initialContent}
                extensions={extensions}
                className="relative min-h-[540px] w-full"
                editorProps={{
                  handleDOMEvents: {
                    keydown: (_view, event) => handleCommandNavigation(event),
                  },
                  attributes: {
                    class:
                      'focus:outline-none min-h-[540px] text-[15px] leading-7 text-zinc-800 dark:text-zinc-200 ' +
                      '[&_h1]:mt-8 [&_h1]:mb-3 [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:tracking-tight [&_h1]:text-zinc-900 dark:[&_h1]:text-zinc-100 ' +
                      '[&_h2]:mt-7 [&_h2]:mb-2.5 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-zinc-900 dark:[&_h2]:text-zinc-100 [&_h2]:border-b [&_h2]:border-zinc-200/60 dark:[&_h2]:border-white/10 [&_h2]:pb-1.5 ' +
                      '[&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:text-zinc-900 dark:[&_h3]:text-zinc-100 ' +
                      '[&_p]:my-2.5 [&_p]:text-zinc-700 dark:[&_p]:text-zinc-300 [&_strong]:font-semibold [&_strong]:text-zinc-900 dark:[&_strong]:text-white',
                  },
                }}
                onUpdate={({ editor }) => {
                  setSaveStatus('Saving...');
                  const text = editor.getText().trim();
                  if (text) {
                    submitStudioManifest({
                      studioId: store.activeStudio,
                      periodKey: store.activeMonth,
                      submittedBy: store.currentViewer.name || 'Koordinator',
                      content: text,
                    });
                  }
                  setSaveStatus('Saved');
                }}
              >
                {/* Slash Command Menu */}
                <EditorCommand className="z-50 h-auto max-h-[330px] w-72 overflow-y-auto rounded-2xl border border-white/80 dark:border-white/10 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-xl p-1.5 shadow-2xl transition-all">
                  <EditorCommandEmpty className="px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400">
                    No matching blocks
                  </EditorCommandEmpty>
                  <EditorCommandList className="space-y-0.5">
                    {suggestionItems.map((item) => (
                      <EditorCommandItem
                        key={item.title}
                        value={item.title}
                        onCommand={(val) => item.command?.(val)}
                        className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm text-zinc-900 dark:text-zinc-100 transition-colors hover:bg-zinc-900/5 dark:hover:bg-white/10 aria-selected:bg-zinc-900/5 dark:aria-selected:bg-white/10"
                      >
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100">
                          {item.icon}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                            {item.title}
                          </p>
                          <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                            {item.description}
                          </p>
                        </div>
                      </EditorCommandItem>
                    ))}
                  </EditorCommandList>
                </EditorCommand>

                <FormatBubbleMenu />
              </EditorContent>
            </EditorRoot>
          )}
        </section>
      </div>
    </div>
  );
}
