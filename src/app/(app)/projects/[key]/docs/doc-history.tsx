"use client";

import { ArchiveIcon, ArrowLeftIcon, EyeIcon, FileDiffIcon, HistoryIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import useSWR, { useSWRConfig } from "swr";
import useSWRInfinite from "swr/infinite";
import { ActorAvatar } from "@/components/actor-avatar";
import { Markdown } from "@/components/markdown";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiRequestError, errorMessage, isConflict } from "@/lib/client/api";
import {
  defaultRevision,
  docRevisionsPath,
  matchesDoc,
  parseVersionParam,
  restoreReplacesLatest,
  revisionEntries,
  type RevisionEntry,
} from "@/lib/client/doc-history";
import { docApiPath, docHref } from "@/lib/client/docs";
import { fullDate, timeAgo } from "@/lib/client/format";
import { diffLines, diffStats, foldUnchanged, type DiffBlock, type DiffLine } from "@/lib/client/line-diff";
import type { Doc, DocRevision, DocRevisionSummary } from "@/lib/client/types";
import { useProjectPeople } from "@/lib/client/use-project-people";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 50;

type RevisionPage = { data: DocRevisionSummary[]; next_cursor: string | null };

/**
 * A page's history at /projects/[key]/docs/[slug]/history: its revisions, newest first, and
 * the picked one (`?v=`) compared with the page as it is now, with Restore.
 */
export function DocHistory({ projectKey, slug }: { projectKey: string; slug: string }) {
  const docKey = docApiPath(projectKey, slug);
  // The same key and fetcher as the page, so going between them doesn't refetch.
  const { data: doc, error } = useSWR(docKey, (path: string) => api<{ data: Doc }>(path).then((r) => r.data));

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
  if (!doc) return <HistorySkeleton />;
  return <History projectKey={projectKey} doc={doc} docKey={docKey} />;
}

function History({ projectKey, doc, docKey }: { projectKey: string; doc: Doc; docKey: string }) {
  const listKey = docRevisionsPath(doc.id);
  const { data, error, mutate, size, setSize, isValidating } = useSWRInfinite(
    (index, previous: RevisionPage | null) => {
      if (index === 0) return `${listKey}?limit=${PAGE_SIZE}`;
      if (!previous?.next_cursor) return null;
      return `${listKey}?limit=${PAGE_SIZE}&cursor=${encodeURIComponent(previous.next_cursor)}`;
    },
    (path: string) => api<RevisionPage>(path),
  );
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();

  // A change to the page (here, in another tab or by an agent, picked up by realtime) is a
  // new revision or an updated latest one.
  const seenVersion = useRef(doc.version);
  useEffect(() => {
    if (seenVersion.current === doc.version) return;
    seenVersion.current = doc.version;
    void mutate();
  }, [doc.version, mutate]);

  const revisions = useMemo(() => (data ?? []).flatMap((page) => page.data), [data]);
  const hasMore = Boolean(data?.at(-1)?.next_cursor);
  const entries = revisionEntries(revisions, !hasMore);
  const selected = data ? defaultRevision(revisions, parseVersionParam(searchParams.get("v"))) : null;
  const loadingMore = isValidating && size > (data?.length ?? 0);

  const select = (version: number) => router.replace(`${pathname}?v=${version}`, { scroll: false });

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-2">
        <Link
          href={docHref(projectKey, doc.slug)}
          className="text-muted-foreground hover:text-foreground flex w-fit items-center gap-1 text-sm"
        >
          <ArrowLeftIcon className="size-3.5" aria-hidden /> {doc.title}
        </Link>
        <h2 className="font-display text-3xl font-bold tracking-[-0.01em]">History</h2>
        <p className="text-muted-foreground text-sm">
          Each version is the page after someone&apos;s edits; quick edits in a row by the same person or agent are kept
          as one.
        </p>
        {doc.archived_at && (
          <p className="text-muted-foreground flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
            <ArchiveIcon className="size-4 shrink-0" aria-hidden /> This page is archived. Restore the page to bring
            back one of its older versions.
          </p>
        )}
      </header>

      {error ? (
        <p className="text-danger text-sm">Couldn&apos;t load the history: {error.message}</p>
      ) : !data ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <nav aria-label="Versions" className="flex flex-col gap-1 max-lg:max-h-72 max-lg:overflow-y-auto">
            <ol className="flex flex-col gap-0.5">
              {entries.map((entry) => (
                <RevisionItem
                  key={entry.revision.id}
                  entry={entry}
                  projectId={doc.project_id}
                  selected={entry.revision.version === selected}
                  onSelect={() => select(entry.revision.version)}
                />
              ))}
            </ol>
            {hasMore && (
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground w-fit text-xs"
                disabled={loadingMore}
                onClick={() => void setSize(size + 1)}
              >
                {loadingMore ? "Loading…" : "Load older versions"}
              </Button>
            )}
          </nav>
          {selected !== null && (
            <RevisionView
              key={selected}
              projectKey={projectKey}
              doc={doc}
              docKey={docKey}
              version={selected}
              latest={revisions[0]}
              onReload={() => void mutate()}
            />
          )}
        </div>
      )}
    </div>
  );
}

function RevisionItem({
  entry,
  projectId,
  selected,
  onSelect,
}: {
  entry: RevisionEntry;
  projectId: string;
  selected: boolean;
  onSelect: () => void;
}) {
  const { name } = useProjectPeople(projectId);
  const { revision, current, created, newTitle } = entry;
  const author = revision.author;
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm",
          selected ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground hover:bg-muted/50",
        )}
      >
        {author ? (
          <ActorAvatar actor={author} label={name(author)} className="mt-0.5 size-5" />
        ) : (
          <span className="bg-muted mt-0.5 size-5 shrink-0 rounded-full" aria-hidden />
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-1.5">
            <span className={cn("truncate", selected && "font-medium")}>{author ? name(author) : "Someone"}</span>
            {current && (
              <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                Current
              </Badge>
            )}
          </span>
          <span className="text-muted-foreground text-xs">
            <time dateTime={revision.created_at} title={fullDate(revision.created_at)}>
              {timeAgo(revision.created_at)}
            </time>{" "}
            · v{revision.version}
            {created && " · created"}
          </span>
          {newTitle && (
            <span className="text-muted-foreground truncate text-xs" title={newTitle}>
              Renamed to “{newTitle}”
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

/** One version: what changed from it to the page now, or the version rendered, and Restore. */
function RevisionView({
  projectKey,
  doc,
  docKey,
  version,
  latest,
  onReload,
}: {
  projectKey: string;
  doc: Doc;
  docKey: string;
  version: number;
  /** The newest revision: what the page holds now. */
  latest: DocRevisionSummary | undefined;
  onReload: () => void;
}) {
  const current = latest?.version === version;
  const { data: revision, error } = useSWR(`${docRevisionsPath(doc.id)}/${version}`, (path: string) =>
    api<{ data: DocRevision }>(path).then((r) => r.data),
  );
  const { name } = useProjectPeople(doc.project_id);
  const diff = useMemo(() => (revision ? diffLines(revision.body, doc.body) : undefined), [revision, doc.body]);
  const [rendered, setRendered] = useState(false);

  if (error) {
    const missing = error instanceof ApiRequestError && error.status === 404;
    return <p className="text-muted-foreground text-sm">{missing ? `There's no version ${version} of this page.` : error.message}</p>;
  }
  if (!revision) return <Skeleton className="h-64" />;

  const same = matchesDoc(revision, doc);
  const showRendered = rendered || diff === null;
  const author = revision.author;

  return (
    <section aria-label={`Version ${revision.version}`} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="text-muted-foreground flex min-w-0 flex-1 flex-wrap items-center gap-x-2 text-sm">
          {author && <ActorAvatar actor={author} label={name(author)} className="size-5" />}
          <span>
            <span className="text-foreground font-medium">Version {revision.version}</span>
            {author ? ` by ${name(author)}` : ""},{" "}
            <time dateTime={revision.created_at} title={fullDate(revision.created_at)}>
              {timeAgo(revision.created_at)}
            </time>
          </span>
        </p>
        {!current && !same && !doc.archived_at && (
          <RestoreButton
            projectKey={projectKey}
            doc={doc}
            docKey={docKey}
            version={revision.version}
            latest={latest}
            onReload={onReload}
          />
        )}
      </div>

      <div className="flex items-center gap-1" role="tablist" aria-label="Show">
        <ViewTab
          active={!showRendered}
          disabled={diff === null}
          onClick={() => setRendered(false)}
          icon={<FileDiffIcon />}
          label="Changes"
        />
        <ViewTab active={showRendered} onClick={() => setRendered(true)} icon={<EyeIcon />} label="This version" />
      </div>

      {showRendered ? (
        <div className="flex flex-col gap-3 rounded-md border px-4 py-3">
          {diff === null && (
            <p className="text-muted-foreground text-sm">
              This version is too different from the current one, or too long, to compare here. This is how it read.
            </p>
          )}
          <h3 className="font-display border-b pb-3 text-2xl font-bold break-words">{revision.title}</h3>
          {revision.body.trim() ? (
            <Markdown className="prose-base">{revision.body}</Markdown>
          ) : (
            <p className="text-muted-foreground text-sm italic">This version is empty.</p>
          )}
        </div>
      ) : same || current ? (
        <p className="text-muted-foreground rounded-md border border-dashed px-4 py-6 text-center text-sm">
          <HistoryIcon className="mx-auto mb-2 size-5" aria-hidden />
          {same ? "This is what the page holds now." : "This is the latest version; the page hasn't changed since."}
        </p>
      ) : (
        <Changes revision={revision} doc={doc} lines={diff!} />
      )}
    </section>
  );
}

/** The title and body changes from a version to the page now, as removed (−) and added (+) lines. */
function Changes({ revision, doc, lines }: { revision: DocRevision; doc: Doc; lines: DiffLine[] }) {
  const stats = diffStats(lines);
  const blocks = useMemo(() => foldUnchanged(lines), [lines]);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-sm">
        Compared with the current page: <span className="text-danger font-medium">−</span> lines are only in this
        version, <span className="text-success font-medium">+</span> lines only in the current page.{" "}
        <span className="whitespace-nowrap">
          ({stats.removed} removed, {stats.added} added)
        </span>
      </p>
      {revision.title !== doc.title && (
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
          <span className="text-muted-foreground">Title:</span>
          <del className="bg-danger/10 rounded-sm px-1 decoration-danger/60">{revision.title}</del>
          <span aria-hidden>→</span>
          <span className="sr-only">changed to</span>
          <ins className="bg-success/10 rounded-sm px-1 no-underline">{doc.title}</ins>
        </p>
      )}
      {stats.added + stats.removed === 0 ? (
        <p className="text-muted-foreground text-sm">The text is the same as now.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border font-mono text-xs leading-5">
          {blocks.map((block, i) => (
            <Block key={i} block={block} />
          ))}
        </div>
      )}
    </div>
  );
}

function Block({ block }: { block: DiffBlock }) {
  const [open, setOpen] = useState(false);
  if (block.type === "skip" && !open) {
    const n = block.lines.length;
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="bg-muted/50 text-muted-foreground hover:text-foreground block w-full px-3 py-1 text-left font-sans"
      >
        Show {n} unchanged {n === 1 ? "line" : "lines"}
      </button>
    );
  }
  return block.lines.map((line, i) => <Line key={i} line={line} />);
}

function Line({ line }: { line: DiffLine }) {
  const text = line.text || " ";
  if (line.type === "same") {
    return (
      <div className="flex whitespace-pre-wrap">
        <span className="text-muted-foreground w-6 shrink-0 text-center select-none" aria-hidden />
        <span className="min-w-0 flex-1 pr-3 break-words">{text}</span>
      </div>
    );
  }
  const added = line.type === "added";
  const Tag = added ? "ins" : "del";
  return (
    <Tag className={cn("flex whitespace-pre-wrap no-underline", added ? "bg-success/10" : "bg-danger/10")}>
      <span className={cn("w-6 shrink-0 text-center font-semibold select-none", added ? "text-success" : "text-danger")}>
        <span aria-hidden>{added ? "+" : "−"}</span>
        <span className="sr-only">{added ? "Added:" : "Removed:"}</span>
      </span>
      <span className="min-w-0 flex-1 pr-3 break-words">{text}</span>
    </Tag>
  );
}

function RestoreButton({
  projectKey,
  doc,
  docKey,
  version,
  latest,
  onReload,
}: {
  projectKey: string;
  doc: Doc;
  docKey: string;
  version: number;
  latest: DocRevisionSummary | undefined;
  onReload: () => void;
}) {
  const router = useRouter();
  const { me } = useProjectPeople(doc.project_id);
  const [replacesLatest, setReplacesLatest] = useState(false);
  const { mutate } = useSWRConfig();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  async function restore() {
    setPending(true);
    try {
      const { data } = await api<{ data: Doc }>(`${docRevisionsPath(doc.id)}/${version}/restore`, {
        method: "POST",
        json: { version: doc.version },
      });
      await mutate(docKey, data, { revalidate: false });
      void mutate(`/projects/${projectKey}/docs`);
      setOpen(false);
      toast(`Restored version ${version}`);
      router.push(docHref(projectKey, data.slug));
    } catch (e) {
      setOpen(false);
      if (isConflict(e)) {
        void mutate(docKey);
        onReload();
        toast("This doc was updated, reloaded");
      } else {
        toast.error(errorMessage(e));
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          // Checked when the dialog opens: it depends on the time.
          setReplacesLatest(restoreReplacesLatest(latest, me?.id));
          setOpen(true);
        }}
      >
        <HistoryIcon /> Restore this version
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Restore version {version}?</DialogTitle>
            <DialogDescription>
              The page&apos;s title and text go back to this version. The restore is saved like an edit by you, so
              it shows in the history and you can go back.
            </DialogDescription>
          </DialogHeader>
          {replacesLatest && (
            <Alert variant="warning">
              <AlertDescription>
                The current version is your own edit from the last few minutes, so the restore replaces it in the
                history: its text won&apos;t be kept. Copy anything you need from it first.
              </AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <DialogClose render={<Button variant="outline">Cancel</Button>} />
            <Button onClick={() => void restore()} disabled={pending}>
              {pending ? "Restoring…" : "Restore"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ViewTab({
  active,
  disabled,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm disabled:opacity-50 [&_svg]:size-3.5",
        active ? "bg-muted text-foreground font-medium" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {icon}
      {label}
    </button>
  );
}

function HistorySkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-9 w-48" />
      <Skeleton className="h-4 w-72" />
      <Skeleton className="h-64" />
    </div>
  );
}
