"use client";

import { ChevronRightIcon, FileTextIcon, SearchIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/client/api";
import {
  buildDocTree,
  docAncestors,
  docHref,
  highlightParts,
  readOpenDocs,
  writeOpenDocs,
  type DocNode,
} from "@/lib/client/docs";
import type { DocSummary } from "@/lib/client/types";
import { cn } from "@/lib/utils";
import { NewDocButton } from "./doc-actions";

type Tree = { data: DocSummary[]; truncated: boolean };
type Match = DocSummary & { snippet: string; highlights: [number, number][] };

/** The project's doc tree as `{ data, truncated }`; the doc pages share it through SWR. */
export function useDocTree(projectKey: string) {
  return useSWR(`/projects/${projectKey}/docs`, (path: string) => api<Tree>(path));
}

/** Docs: a sidebar with search and the page tree, and the open page beside it. */
export function DocsShell({ projectKey, children }: { projectKey: string; children: React.ReactNode }) {
  const [query, setQuery] = useState("");
  const search = useDebounced(query.trim(), 250);

  return (
    <main className="mx-auto flex min-h-0 w-full max-w-[77rem] flex-1 flex-col gap-6 px-4 pb-8 md:flex-row">
      <aside aria-label="Docs" className="flex shrink-0 flex-col gap-3 md:w-64 md:overflow-y-auto">
        <Input
          // A plain text field: type="search" adds the browser's own clear button next to ours.
          type="text"
          role="searchbox"
          aria-label="Search docs"
          placeholder="Search docs"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setQuery("");
          }}
          leadingIcon={<SearchIcon className="size-4" />}
          trailingIcon={
            query ? (
              <button type="button" aria-label="Clear search" onClick={() => setQuery("")}>
                <XIcon className="size-4" />
              </button>
            ) : undefined
          }
        />
        <NewDocButton projectKey={projectKey} />
        {search ? (
          <SearchResults projectKey={projectKey} q={search} onPick={() => setQuery("")} />
        ) : (
          <DocTree projectKey={projectKey} />
        )}
      </aside>
      <div className="min-w-0 flex-1 md:overflow-y-auto">{children}</div>
    </main>
  );
}

export function DocsShellSkeleton() {
  return (
    <main className="mx-auto flex w-full max-w-[77rem] flex-1 gap-6 px-4 pb-8">
      <div className="flex w-64 flex-col gap-2">
        <Skeleton className="h-9" />
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-6" />
        ))}
      </div>
      <Skeleton className="h-64 flex-1" />
    </main>
  );
}

function DocTree({ projectKey }: { projectKey: string }) {
  const { data: tree, error } = useDocTree(projectKey);
  const { slug } = useParams<{ slug?: string }>();
  const [open, setOpen] = useState<Set<string>>(new Set());

  // Read after mounting: the server can't see localStorage, so reading it while rendering
  // would make the first render differ from the server's.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpen(readOpenDocs(projectKey));
  }, [projectKey]);

  const roots = useMemo(() => buildDocTree(tree?.data ?? []), [tree]);
  const active = tree?.data.find((d) => d.slug === slug);
  // The open page's parents are always expanded, without being remembered.
  const shown = useMemo(() => {
    const ids = new Set(open);
    if (active && tree) for (const parent of docAncestors(tree.data, active.id)) ids.add(parent.id);
    return ids;
  }, [open, active, tree]);

  const toggle = (id: string) => {
    const next = new Set(shown);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpen(next);
    writeOpenDocs(projectKey, next);
  };

  if (error) return <p className="text-danger text-sm">Couldn&apos;t load docs: {error.message}</p>;
  if (!tree) {
    return (
      <div className="flex flex-col gap-2">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-6" />
        ))}
      </div>
    );
  }
  if (roots.length === 0) return null;

  return (
    <nav aria-label="Pages">
      <ul role="tree" className="flex flex-col gap-0.5">
        {roots.map((node) => (
          <TreeItem key={node.id} node={node} depth={0} projectKey={projectKey} activeId={active?.id} open={shown} onToggle={toggle} />
        ))}
      </ul>
      {tree.truncated && (
        <p className="text-muted-foreground mt-2 text-xs">Showing the first {tree.data.length} pages. Search to find others.</p>
      )}
    </nav>
  );
}

function TreeItem({
  node,
  depth,
  projectKey,
  activeId,
  open,
  onToggle,
}: {
  node: DocNode;
  depth: number;
  projectKey: string;
  activeId: string | undefined;
  open: ReadonlySet<string>;
  onToggle: (id: string) => void;
}) {
  const expanded = open.has(node.id);
  const hasChildren = node.children.length > 0;
  return (
    <li role="treeitem" aria-expanded={hasChildren ? expanded : undefined} aria-selected={node.id === activeId}>
      <div
        className={cn(
          "flex items-center gap-1 rounded-md pr-2 text-sm",
          node.id === activeId ? "bg-muted text-foreground font-medium" : "text-muted-foreground hover:text-foreground",
        )}
        style={{ paddingLeft: `${depth * 0.875}rem` }}
      >
        {hasChildren ? (
          <button
            type="button"
            aria-label={`${expanded ? "Collapse" : "Expand"} ${node.title}`}
            onClick={() => onToggle(node.id)}
            className="hover:bg-accent flex size-6 shrink-0 items-center justify-center rounded"
          >
            <ChevronRightIcon className={cn("size-3.5 transition-transform", expanded && "rotate-90")} />
          </button>
        ) : (
          <span className="flex size-6 shrink-0 items-center justify-center">
            <FileTextIcon className="size-3.5 opacity-60" aria-hidden />
          </span>
        )}
        <Link
          href={docHref(projectKey, node.slug)}
          aria-current={node.id === activeId ? "page" : undefined}
          className="min-w-0 flex-1 truncate py-1"
          title={node.title}
        >
          {node.title}
        </Link>
      </div>
      {hasChildren && expanded && (
        <ul role="group" className="flex flex-col gap-0.5">
          {node.children.map((child) => (
            <TreeItem
              key={child.id}
              node={child}
              depth={depth + 1}
              projectKey={projectKey}
              activeId={activeId}
              open={open}
              onToggle={onToggle}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

function SearchResults({ projectKey, q, onPick }: { projectKey: string; q: string; onPick: () => void }) {
  const { data, error, isLoading } = useSWR(
    `/projects/${projectKey}/docs/search?q=${encodeURIComponent(q)}&limit=20`,
    (path: string) => api<{ data: Match[] }>(path).then((r) => r.data),
    { keepPreviousData: true },
  );

  if (error) return <p className="text-danger text-sm">Couldn&apos;t search: {error.message}</p>;
  if (!data) return isLoading ? <Skeleton className="h-16" /> : null;
  if (data.length === 0) return <p className="text-muted-foreground text-sm">No pages match “{q}”.</p>;

  return (
    <ul aria-label="Search results" className="flex flex-col gap-1">
      {data.map((match) => (
        <li key={match.id}>
          <Link
            href={docHref(projectKey, match.slug)}
            onClick={onPick}
            className="hover:bg-muted flex flex-col gap-0.5 rounded-md px-2 py-1.5"
          >
            <span className="text-sm font-medium">{match.title}</span>
            {match.snippet && (
              <span className="text-muted-foreground line-clamp-3 text-xs">
                {highlightParts(match.snippet, match.highlights).map((part, i) =>
                  part.match ? (
                    <mark key={i} className="text-foreground rounded-sm bg-yellow-200/60 dark:bg-yellow-500/30">
                      {part.text}
                    </mark>
                  ) : (
                    <span key={i}>{part.text}</span>
                  ),
                )}
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function useDebounced<T>(value: T, ms: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}
