"use client";

import { ArchiveIcon, ChevronRightIcon, FileTextIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import useSWR from "swr";
import { ActorAvatar } from "@/components/actor-avatar";
import { Markdown } from "@/components/markdown";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiRequestError } from "@/lib/client/api";
import { buildDocTree, docAncestors, docApiPath, docHref } from "@/lib/client/docs";
import { fullDate, timeAgo } from "@/lib/client/format";
import type { Doc } from "@/lib/client/types";
import { useProjectPeople } from "@/lib/client/use-project-people";
import { useDocTree } from "./docs-shell";

/**
 * /projects/[key]/docs: goes to the first page of the tree (replacing the URL, so Back skips
 * it and the tree highlights it), or shows the empty state for a project without docs.
 */
export function DocsHome({ projectKey }: { projectKey: string }) {
  const { data: tree, error } = useDocTree(projectKey);
  const router = useRouter();
  const first = tree ? buildDocTree(tree.data)[0] : undefined;
  useEffect(() => {
    if (first) router.replace(docHref(projectKey, first.slug));
  }, [first, projectKey, router]);
  if (error) return null; // The tree shows the error.
  if (tree && !first) return <NoDocs />;
  return <DocSkeleton />;
}

function NoDocs() {
  return (
    <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-16 text-center text-sm">
      <FileTextIcon className="size-6" aria-hidden />
      <p className="text-foreground font-medium">No docs yet</p>
      <p className="max-w-md">
        Docs are Markdown pages about this project, like how it&apos;s set up, decisions and conventions, written by
        people and agents. Agents connected through MCP can write them with <code>create_doc</code>, and they check
        them before starting work.
      </p>
    </div>
  );
}

/** One page: breadcrumbs, title, who last changed it, and its Markdown. */
export function DocPage({ projectKey, slug }: { projectKey: string; slug: string }) {
  const { data: doc, error } = useSWR(docApiPath(projectKey, slug), (path: string) =>
    api<{ data: Doc }>(path).then((r) => r.data),
  );
  const { data: tree } = useDocTree(projectKey);

  if (error) {
    const missing = error instanceof ApiRequestError && (error.status === 404 || error.status === 400);
    return (
      <div className="flex flex-col items-start gap-2 py-8">
        <p className="font-medium">{missing ? "This page doesn't exist" : "Couldn't load this page"}</p>
        <p className="text-muted-foreground text-sm">
          {missing ? "It may have been renamed. Pick a page from the list or search for it." : error.message}
        </p>
      </div>
    );
  }
  if (!doc) return <DocSkeleton />;

  const parents = tree ? docAncestors(tree.data, doc.id) : [];
  return (
    <article className="flex flex-col gap-4">
      <header className="flex flex-col gap-2">
        {parents.length > 0 && (
          <nav aria-label="Breadcrumbs">
            <ol className="text-muted-foreground flex flex-wrap items-center gap-1 text-sm">
              {parents.map((parent) => (
                <li key={parent.id} className="flex items-center gap-1">
                  <Link href={docHref(projectKey, parent.slug)} className="hover:text-foreground">
                    {parent.title}
                  </Link>
                  <ChevronRightIcon className="size-3.5" aria-hidden />
                </li>
              ))}
            </ol>
          </nav>
        )}
        <h2 className="font-display text-3xl font-bold tracking-[-0.01em] break-words">{doc.title}</h2>
        <DocMeta doc={doc} />
        {doc.archived_at && (
          <p className="text-muted-foreground flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
            <ArchiveIcon className="size-4" aria-hidden /> This page is archived.
          </p>
        )}
      </header>
      {doc.body.trim() ? (
        <Markdown className="prose-base">{doc.body}</Markdown>
      ) : (
        <p className="text-muted-foreground text-sm italic">This page is empty.</p>
      )}
    </article>
  );
}

function DocMeta({ doc }: { doc: Doc }) {
  const { name } = useProjectPeople(doc.project_id);
  const editor = doc.updated_by ?? doc.created_by;
  return (
    <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      {editor && <ActorAvatar actor={editor} label={name(editor)} className="size-5" />}
      <span>
        Edited <time dateTime={doc.updated_at} title={fullDate(doc.updated_at)}>{timeAgo(doc.updated_at)}</time>
        {editor ? ` by ${name(editor)}` : ""}
      </span>
      <span aria-hidden>·</span>
      <code className="text-xs" title="Use this to refer to the page, e.g. with agents">
        {doc.ref}
      </code>
    </p>
  );
}

function DocSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-9 w-2/3" />
      <Skeleton className="h-4 w-48" />
      <Skeleton className="h-40" />
    </div>
  );
}
