import { useEffect, useState } from "react";
import { BookOpen, FileText, Trash2 } from "lucide-react";
import type { AuditEntry, DocMeta } from "../types.ts";

interface Props {
  auditEntries: AuditEntry[];
  onRefreshAudit: () => Promise<void>;
}

function renderMarkdownBlocks(markdown: string) {
  const lines = markdown.split("\n");
  const blocks: Array<{ kind: "h1" | "h2" | "h3" | "code" | "text"; content: string; lang?: string }> = [];
  let inCode = false;
  let codeLang = "";
  let codeBuf: string[] = [];
  let textBuf: string[] = [];

  const flushText = () => {
    const joined = textBuf.join("\n").trim();
    if (joined) blocks.push({ kind: "text", content: joined });
    textBuf = [];
  };

  for (const line of lines) {
    if (line.startsWith("```")) {
      if (!inCode) {
        flushText();
        inCode = true;
        codeLang = line.slice(3).trim();
        codeBuf = [];
      } else {
        blocks.push({ kind: "code", content: codeBuf.join("\n"), lang: codeLang });
        inCode = false;
        codeLang = "";
        codeBuf = [];
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(line);
      continue;
    }
    if (line.startsWith("# ")) {
      flushText();
      blocks.push({ kind: "h1", content: line.slice(2).trim() });
    } else if (line.startsWith("## ")) {
      flushText();
      blocks.push({ kind: "h2", content: line.slice(3).trim() });
    } else if (line.startsWith("### ")) {
      flushText();
      blocks.push({ kind: "h3", content: line.slice(4).trim() });
    } else if (line.trim() === "") {
      flushText();
    } else {
      textBuf.push(line);
    }
  }
  flushText();

  return blocks.map((b, idx) => {
    if (b.kind === "h1") {
      return (
        <h1 key={idx} className="text-xl font-bold text-slate-100">
          {b.content}
        </h1>
      );
    }
    if (b.kind === "h2") {
      return (
        <h2 key={idx} className="mt-5 border-b border-slate-800 pb-1.5 text-base font-semibold text-sky-300">
          {b.content}
        </h2>
      );
    }
    if (b.kind === "h3") {
      return (
        <h3 key={idx} className="mt-4 text-sm font-semibold text-slate-200">
          {b.content}
        </h3>
      );
    }
    if (b.kind === "code") {
      return (
        <pre
          key={idx}
          className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-emerald-300"
        >
          {b.content}
        </pre>
      );
    }
    return (
      <p key={idx} className="whitespace-pre-wrap text-xs leading-relaxed text-slate-300">
        {b.content}
      </p>
    );
  });
}

export function DocsAndAuditTab({ auditEntries, onRefreshAudit }: Props) {
  const [docs, setDocs] = useState<DocMeta[]>([]);
  const [activeSlug, setActiveSlug] = useState("framework-api");
  const [docContent, setDocContent] = useState("");

  useEffect(() => {
    fetch("/api/docs")
      .then((r) => r.json())
      .then((json) => {
        if (Array.isArray(json.docs)) setDocs(json.docs);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetch(`/api/docs/${encodeURIComponent(activeSlug)}`)
      .then((r) => r.json())
      .then((json) => setDocContent(json.content || ""))
      .catch(() => setDocContent(""));
  }, [activeSlug]);

  async function clearAudit() {
    await fetch("/api/audit", { method: "DELETE" });
    await onRefreshAudit();
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-5">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold tracking-wide text-slate-200 uppercase">
              Audit Log (JSONL)
            </h2>
          </div>
          {auditEntries.length > 0 && (
            <button
              type="button"
              onClick={clearAudit}
              className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-xs text-slate-400 hover:text-slate-200"
            >
              <Trash2 className="h-3 w-3" />
              Clear
            </button>
          )}
        </div>

        <div className="max-h-[560px] space-y-2.5 overflow-auto pr-1">
          {auditEntries.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
              No audit records yet. Run an agent or flow to generate JSONL audit entries.
            </div>
          ) : (
            auditEntries.map((entry) => (
              <div
                key={entry.id}
                className="rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs"
              >
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-sky-300">{entry.name}</span>
                  <span className="text-slate-500">{new Date(entry.ts).toLocaleTimeString()}</span>
                </div>
                <div className="truncate text-slate-400">in: {entry.input}</div>
                {entry.error ? (
                  <div className="mt-1 text-rose-400">error: {entry.error}</div>
                ) : (
                  <div className="mt-1 line-clamp-2 text-emerald-300">out: {entry.content}</div>
                )}
                {entry.usage && Object.keys(entry.usage).length > 0 && (
                  <div className="mt-1 text-[11px] text-slate-500">
                    usage: {JSON.stringify(entry.usage)}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-7">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold tracking-wide text-slate-200 uppercase">
              pi2py Documentation
            </h2>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {docs.map((d) => (
              <button
                key={d.slug}
                type="button"
                onClick={() => setActiveSlug(d.slug)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                  activeSlug === d.slug
                    ? "bg-sky-600 text-white"
                    : "border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                }`}
              >
                {d.title}
              </button>
            ))}
          </div>
        </div>

        <article className="max-h-[540px] space-y-3 overflow-auto pr-2">
          {renderMarkdownBlocks(docContent)}
        </article>
      </section>
    </div>
  );
}
