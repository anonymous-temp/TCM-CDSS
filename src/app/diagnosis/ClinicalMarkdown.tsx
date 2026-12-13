import React, { Fragment, useId, type ReactNode } from "react";
import { Lexer, type MarkedToken, type Token, type Tokens } from "marked";
import { decodeNamedCharacterReference } from "decode-named-character-reference";
import { markdownUrlTransform } from "@/lib/safe-url";

const markdownComponents = {
  img: ({ alt }: React.ImgHTMLAttributes<HTMLImageElement>) => (
    <span className="my-2 inline-flex rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[12px] font-medium text-amber-700">
      已隐藏外部图片{alt ? `：${alt}` : ""}
    </span>
  ),
  table: ({ children, ...props }: React.TableHTMLAttributes<HTMLTableElement>) => (
    <div className="not-prose my-3 block w-full max-w-full overflow-x-auto rounded-xl border border-gray-200 bg-white">
      <table className="w-max min-w-[820px] border-separate border-spacing-0 text-left text-xs" {...props}>
        {children}
      </table>
    </div>
  ),
  th: ({ children, ...props }: React.ThHTMLAttributes<HTMLTableCellElement>) => (
    <th className="border-b border-gray-200 bg-gray-50 px-3 py-2 align-top font-semibold text-gray-700" {...props}>
      {children}
    </th>
  ),
  td: ({ children, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>) => (
    <td className="border-b border-gray-100 px-3 py-2 align-top leading-relaxed text-gray-700" {...props}>
      {children}
    </td>
  ),
};

// 只解码完整字符引用。所有文本由 React 转义，Markdown 中的 HTML 不进入 DOM。
function decodeText(text: string) {
  return text.replace(/&([a-zA-Z][a-zA-Z0-9]{0,31}|#[0-9]{1,7}|#[xX][\da-fA-F]{1,6});/g,
    (raw, name: string) => {
      if (!name.startsWith("#")) return decodeNamedCharacterReference(name) || raw;
      const value = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return !value || value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff) ? "\uFFFD" : String.fromCodePoint(value);
    });
}

function renderContent(content: string, id: string) {
  const { img: HiddenImage, table: Table, th: Header, td: Cell } = markdownComponents;
  const notes = new Map<string, { index: number; text: string }>();
  const tokens = Lexer.lex(content, {
    gfm: true,
    extensions: {
      renderers: {}, childTokens: {},
      // 先收集脚注定义，避免把脚注正文当作链接目的地。
      block: [(source) => {
        const match = /^ {0,3}\[\^([^\]\r\n]+)\]:[ \t]*([^\n]*(?:\n(?: {4}|\t)[^\n]*)*)/.exec(source);
        if (!match) return;
        const name = match[1].toLowerCase();
        if (notes.has(name)) return { type: "text", raw: match[0], text: match[0] };
        notes.set(name, { index: notes.size + 1, text: match[2].replace(/\n(?: {4}|\t)/g, "\n") });
        return { type: "space", raw: match[0] };
      }],
      inline: [(source) => {
        const match = /^\[\^([^\]\r\n]+)\]/.exec(source);
        if (match) return { type: "footnote", raw: match[0] };
      }],
    },
  });
  function row(cells: Tokens.TableCell[], index: number) {
    return <tr key={index}>{cells.map((cell, i) => {
      const Tag = cell.header ? Header : Cell;
      return <Tag key={i} style={cell.align ? { textAlign: cell.align } : undefined}>{nodes(cell.tokens)}</Tag>;
    })}</tr>;
  }
  function nodes(items: Token[], literal = false): ReactNode {
    return items.map((item, index) => {
      if (item.type === "footnote") {
        const note = notes.get(item.raw.slice(2, -1).toLowerCase());
        return note ? <sup key={index}><a href={`#${id}-note-${note.index}`}>{note.index}</a></sup> : item.raw;
      }
      return <Fragment key={index}>{node(item as MarkedToken, literal)}</Fragment>;
    });
  }
  function node(token: MarkedToken, literal: boolean): ReactNode {
    switch (token.type) {
      case "space": case "def": return null;
      case "text": return token.tokens ? nodes(token.tokens, literal) : literal ? token.text : decodeText(token.text);
      case "html": case "escape": return token.text;
      case "paragraph": return <p>{nodes(token.tokens)}</p>;
      case "heading": {
        const Heading = (["h1", "h2", "h3", "h4", "h5", "h6"] as const)[token.depth - 1];
        return <Heading>{nodes(token.tokens)}</Heading>;
      }
      case "strong": return <strong>{nodes(token.tokens)}</strong>;
      case "em": return <em>{nodes(token.tokens)}</em>;
      case "del": return <del>{nodes(token.tokens)}</del>;
      case "br": return <br />;
      case "hr": return <hr />;
      case "code": return <pre><code>{token.text}{"\n"}</code></pre>;
      case "codespan": return <code>{token.text}</code>;
      case "blockquote": return <blockquote>{nodes(token.tokens)}</blockquote>;
      case "image": return <HiddenImage alt={decodeText(token.text)} />;
      case "link": {
        const href = markdownUrlTransform(token.autolink ? token.href : decodeText(token.href));
        const children = nodes(token.tokens, token.autolink);
        if (!href || /[\\\r\n\t]/.test(href)) return children;
        return <a href={href} title={token.title ? decodeText(token.title) : undefined}>{children}</a>;
      }
      case "list": return token.ordered
        ? <ol start={typeof token.start === "number" && token.start !== 1 ? token.start : undefined}>{nodes(token.items)}</ol>
        : <ul>{nodes(token.items)}</ul>;
      case "list_item": return <li>{nodes(token.tokens)}</li>;
      case "checkbox": return <><input type="checkbox" disabled checked={token.checked} />{" "}</>;
      case "table": return <Table><thead>{row(token.header, 0)}</thead><tbody>{token.rows.map(row)}</tbody></Table>;
    }
    // 新增的词法单元至少保留原始文本，不能吞掉风险提示。
    return (token as Token).raw;
  }
  return <>{nodes(tokens)}{notes.size > 0 &&
    <ol aria-label="脚注">{Array.from(notes.values(), note =>
      <li id={`${id}-note-${note.index}`} key={note.index}>{nodes(Lexer.lex(note.text, { gfm: true }))}</li>)}</ol>}</>;
}

export function ClinicalMarkdown({ content }: { content: string }) {
  const id = useId();
  try {
    return renderContent(content, id);
  } catch {
    // 极端嵌套或流式残片导致词法分析失败时，仍显示完整内容。
    return <div className="whitespace-pre-wrap">{content}</div>;
  }
}
