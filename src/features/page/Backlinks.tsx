import { useMemo } from "preact/hooks";
import type { Page } from "../../../shared/types";
import { navigate } from "../../kit/router";
import { backlinksOf, getReferenceTick, mentionsOf } from "../../store";

/** このページへのリンクと、リンクはないが名前が出てくるページ */
export function Backlinks({ page }: { page: Page }) {
  const id = page.id;
  const references = getReferenceTick(id);
  const backlinks = useMemo(() => backlinksOf(id), [id, references]);
  const mentions = useMemo(() => (mentionsOf(page, new Set(backlinks.map((b) => b.page.id)))), [id, references, page.title]);
  if (!backlinks.length && !mentions.length) return null;
  return (
    <aside class="backlinks">
      {backlinks.length > 0 && <h3>このページへのリンク（{backlinks.length}）</h3>}
      {backlinks.map(({ page: b, line }) => (
        <a key={b.id} class="backlink" href={`/p/${b.id}`} onClick={(e) => (e.preventDefault(), navigate(`/p/${b.id}`))}>
          <span class="backlink-title">
            {b.title || "無題"}
            {b.folder && <span class="pi-folder">{b.folder}</span>}
          </span>
          <span class="backlink-line">{line.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^[-*#>\s]+/, "").slice(0, 120)}</span>
        </a>
      ))}
      {mentions.length > 0 && (
        <details class="mentions">
          <summary>リンクはないが名前が出てくるページ（{mentions.length}）</summary>
          {mentions.map((m) => (
            <a key={m.id} href={`/p/${m.id}`} onClick={(e) => (e.preventDefault(), navigate(`/p/${m.id}`))}>
              {m.title || "無題"}
            </a>
          ))}
        </details>
      )}
    </aside>
  );
}
