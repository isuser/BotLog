"use client";

import { ArchiveIcon, ChevronRightIcon, FileTextIcon, PencilIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { ActorAvatar } from "@/components/actor-avatar";
import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiRequestError } from "@/lib/client/api";
import { docHistoryHref } from "@/lib/client/doc-history";
import { buildDocTree, docAncestors, docApiPath, docHref } from "@/lib/client/docs";
import { fullDate, timeAgo } from "@/lib/client/format";
import type { Doc } from "@/lib/client/types";
import { isPlainKey, isTypingTarget, useKeydown } from "@/lib/client/shortcuts";
import { useProjectPeople } from "@/lib/client/use-project-people";
import { DocActions, NewDocDialog } from "./doc-actions";
import { DocEditor } from "./doc-editor";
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
  if (tree && !first) return <NoDocs projectKey={projectKey} />;
  return <DocSkeleton />;
}

function NoDocs({ projectKey }: { projectKey: string }) {
  const [creating, setCreating] = useState(false);
  return (
    <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-16 text-center text-sm">
      <FileTextIcon className="size-6" aria-hidden />
      <p className="text-foreground font-medium">No docs yet</p>
      <p className="max-w-md">
        Docs are Markdown pages about this project, like how it&apos;s set up, decisions and conventions, written by
        people and agents. Agents connected through MCP can write them too, and they check them before starting work.
      </p>
      <Button className="mt-2" onClick={() => setCreating(true)}>
        <PlusIcon /> Write the first page
      </Button>
      <NewDocDialog projectKey={projectKey} parent={null} open={creating} onOpenChange={setCreating} />
    </div>
  );
}

/**
 * One page: breadcrumbs, title, who last changed it, and its Markdown, or the editor. `?edit=1`
 * (set after creating a page) opens the editor straight away.
 */
export function DocPage({ projectKey, slug }: { projectKey: string; slug: string }) {
  const docKey = docApiPath(projectKey, slug);
  const treeKey = `/projects/${projectKey}/docs`;
  const { data: doc, error } = useSWR(docKey, (path: string) => api<{ data: Doc }>(path).then((r) => r.data));
  const { data: tree } = useDocTree(projectKey);
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const [editing, setEditing] = useState(false);

  // Take ?edit=1 once, then drop it, so a reload or a shared link shows the page.
  const editParam = searchParams.get("edit") === "1";
  if (editParam && !editing) setEditing(true);
  useEffect(() => {
    if (editParam) router.replace(pathname, { scroll: false });
  }, [editParam, pathname, router]);

  useKeydown(
    (e) => {
      if (e.key !== "e" || !isPlainKey(e) || isTypingTarget(e.target) || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      setEditing(true);
    },
    Boolean(doc && !doc.archived_at && !editing),
  );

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
  if (editing && !doc.archived_at) {
    return <DocEditor key={doc.id} doc={doc} docKey={docKey} treeKey={treeKey} onDone={() => setEditing(false)} />;
  }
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
        <div className="flex items-start gap-2">
          <h2 className="font-display min-w-0 flex-1 text-3xl font-bold tracking-[-0.01em] break-words">{doc.title}</h2>
          <div className="flex shrink-0 items-center gap-1 pt-1">
            {!doc.archived_at && (
              <Button variant="outline" size="sm" onClick={() => setEditing(true)} title="Edit (E)">
                <PencilIcon /> Edit
              </Button>
            )}
            <DocActions projectKey={projectKey} doc={doc} docs={tree?.data ?? []} docKey={docKey} />
          </div>
        </div>
        <DocMeta projectKey={projectKey} doc={doc} />
        {doc.archived_at && (
          <p className="text-muted-foreground flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
            <ArchiveIcon className="size-4" aria-hidden /> This page is archived. Restore it to edit it or see it in
            the docs again.
          </p>
        )}
      </header>
      {doc.body.trim() ? (
        <Markdown className="prose-base">{doc.body}</Markdown>
      ) : (
        <p className="text-muted-foreground text-sm italic">
          This page is empty.{" "}
          {!doc.archived_at && (
            <button type="button" className="underline" onClick={() => setEditing(true)}>
              Write it
            </button>
          )}
        </p>
      )}
    </article>
  );
}

function DocMeta({ projectKey, doc }: { projectKey: string; doc: Doc }) {
  const { name } = useProjectPeople(doc.project_id);
  const editor = doc.updated_by ?? doc.created_by;
  return (
    <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      {editor && <ActorAvatar actor={editor} label={name(editor)} className="size-5" />}
      <Link href={docHistoryHref(projectKey, doc.slug)} className="hover:text-foreground hover:underline">
        Edited <time dateTime={doc.updated_at} title={fullDate(doc.updated_at)}>{timeAgo(doc.updated_at)}</time>
        {editor ? ` by ${name(editor)}` : ""}
      </Link>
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
