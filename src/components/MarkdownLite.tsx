import { useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { validateApprovedUrl } from '../lib/karenLogic';

function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={key++} className="font-semibold text-[#E6E8ED]">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={key++}
          className="rounded bg-[#1E232E]/80 px-1.5 py-0.5 font-mono text-[12px] text-[#C5A46D]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        const check = validateApprovedUrl(linkMatch[2]);
        if (check.valid && check.normalized) {
          parts.push(
            <a
              key={key++}
              href={check.normalized}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#C5A46D] underline decoration-[#C5A46D]/40 underline-offset-2 hover:text-[#D6BA88]"
            >
              {linkMatch[1]}
            </a>,
          );
        } else {
          parts.push(linkMatch[1]);
        }
      }
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div className="my-2 overflow-hidden rounded-lg border border-[#E6E8ED]/10 bg-[#090B10]">
      <div className="flex items-center justify-between border-b border-[#E6E8ED]/10 px-3 py-1.5 text-[11px] text-[#9299A5]">
        <span className="font-mono">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 text-[#9299A5] hover:text-[#E6E8ED]"
        >
          {copied ? <Check className="h-3 w-3 text-[#C5A46D]" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-[#E6E8ED]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MarkdownLite({ content }: { content: string }) {
  const blocks: ReactNode[] = [];
  const fenceRegex = /```(\w+)?\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  const pushProse = (prose: string) => {
    const lines = prose.split('\n');
    let listItems: string[] = [];

    const flushList = () => {
      if (listItems.length === 0) return;
      blocks.push(
        <ul key={key++} className="my-1.5 ml-4 list-disc space-y-1 text-[#E6E8ED]">
          {listItems.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>,
      );
      listItems = [];
    };

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (!line.trim()) {
        flushList();
        continue;
      }
      if (/^[-*]\s+/.test(line.trim())) {
        listItems.push(line.trim().replace(/^[-*]\s+/, ''));
        continue;
      }
      if (/^\d+\.\s+/.test(line.trim())) {
        listItems.push(line.trim().replace(/^\d+\.\s+/, ''));
        continue;
      }
      flushList();
      if (line.startsWith('### ')) {
        blocks.push(
          <h4 key={key++} className="mt-3 mb-1 text-sm font-semibold text-[#E6E8ED]">
            {renderInline(line.slice(4))}
          </h4>,
        );
      } else if (line.startsWith('## ')) {
        blocks.push(
          <h3 key={key++} className="mt-3 mb-1 text-base font-semibold text-[#E6E8ED]">
            {renderInline(line.slice(3))}
          </h3>,
        );
      } else {
        blocks.push(
          <p key={key++} className="leading-relaxed text-[#E6E8ED]">
            {renderInline(line)}
          </p>,
        );
      }
    }
    flushList();
  };

  while ((match = fenceRegex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      pushProse(content.slice(lastIndex, match.index));
    }
    blocks.push(<CodeBlock key={key++} language={match[1] ?? ''} code={match[2].replace(/\n$/, '')} />);
    lastIndex = fenceRegex.lastIndex;
  }

  if (lastIndex < content.length) {
    pushProse(content.slice(lastIndex));
  }

  return <div className="space-y-2 text-[14px]">{blocks}</div>;
}
