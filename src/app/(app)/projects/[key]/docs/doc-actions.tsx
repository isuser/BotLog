"use client";

import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  FilePlusIcon,
  FolderInputIcon,
  HistoryIcon,
  MoreHorizontalIcon,
  PlusIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { useSWRConfig } from "swr";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, errorMessage, isConflict } from "@/lib/client/api";
import { docHistoryHref } from "@/lib/client/doc-history";
import { docHref, moveTargets } from "@/lib/client/docs";
import type { Doc, DocSummary } from "@/lib/client/types";

const TOP_LEVEL = "top";

/** A new page, at the top level or under `parent`; opens it to edit. */
export function NewDocDialog({
  projectKey,
  parent,
  open,
  onOpenChange,
}: {
  projectKey: string;
  parent: Pick<DocSummary, "id" | "title"> | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!title.trim()) return;
    setPending(true);
    setError(null);
    try {
      const { data } = await api<{ data: Doc }>(`/projects/${projectKey}/docs`, {
        method: "POST",
        json: { title: title.trim(), ...(parent ? { parent_id: parent.id } : {}) },
      });
      await mutate(`/projects/${projectKey}/docs`);
      close(false);
      router.push(`${docHref(projectKey, data.slug)}?edit=1`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  function close(next: boolean) {
    onOpenChange(next);
    if (!next) {
      setTitle("");
      setError(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{parent ? "New subpage" : "New page"}</DialogTitle>
            <DialogDescription>
              {parent ? `A page under “${parent.title}”.` : "A top-level page in this project's docs."} You can write
              it next.
            </DialogDescription>
          </DialogHeader>
          {error && (
            <Alert variant="danger">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor="new-doc-title">Title</Label>
            <Input id="new-doc-title" autoFocus value={title} maxLength={500} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <DialogFooter>
            <DialogClose render={<Button variant="outline">Cancel</Button>} />
            <Button type="submit" disabled={pending || !title.trim()}>
              Create page
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** "New page" at the top of the tree. */
export function NewDocButton({ projectKey }: { projectKey: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" className="justify-start" onClick={() => setOpen(true)}>
        <PlusIcon /> New page
      </Button>
      <NewDocDialog projectKey={projectKey} parent={null} open={open} onOpenChange={setOpen} />
    </>
  );
}

type Dialogs = "subpage" | "move" | "archive" | null;

/** A page's menu: add a subpage, move it, see its history, archive it. Restore and History for an archived page. */
export function DocActions({
  projectKey,
  doc,
  docs,
  docKey,
}: {
  projectKey: string;
  doc: Doc;
  docs: DocSummary[];
  docKey: string;
}) {
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const treeKey = `/projects/${projectKey}/docs`;

  /** Runs a write; on a conflict reloads the page and says so. */
  async function write(run: () => Promise<void>) {
    setPending(true);
    try {
      await run();
    } catch (e) {
      if (isConflict(e)) {
        void mutate(docKey);
        toast("This doc was updated, reloaded");
      } else {
        toast.error(errorMessage(e));
      }
    } finally {
      setPending(false);
    }
  }

  const restore = () =>
    write(async () => {
      const { data } = await api<{ data: Doc }>(`/docs/${doc.id}/restore`, { method: "POST" });
      await mutate(docKey, data, { revalidate: false });
      void mutate(treeKey);
      toast("Page restored");
    });

  const open = (which: Dialogs) => {
    setMenuOpen(false);
    setDialog(which);
  };

  const history = (
    <MenuItem
      icon={<HistoryIcon />}
      label="History"
      onClick={() => {
        setMenuOpen(false);
        router.push(docHistoryHref(projectKey, doc.slug));
      }}
    />
  );

  if (doc.archived_at) {
    return (
      <>
        <Button variant="outline" size="sm" onClick={restore} disabled={pending}>
          <ArchiveRestoreIcon /> Restore
        </Button>
        <Popover open={menuOpen} onOpenChange={setMenuOpen}>
          <PopoverTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More actions for this page" />}>
            <MoreHorizontalIcon />
          </PopoverTrigger>
          <PopoverContent align="end" arrow={false} className="flex w-48 flex-col p-1">
            {history}
          </PopoverContent>
        </Popover>
      </>
    );
  }

  return (
    <>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More actions for this page" />}>
          <MoreHorizontalIcon />
        </PopoverTrigger>
        <PopoverContent align="end" arrow={false} className="flex w-48 flex-col p-1">
          <MenuItem icon={<FilePlusIcon />} label="Add subpage" onClick={() => open("subpage")} />
          <MenuItem icon={<FolderInputIcon />} label="Move to…" onClick={() => open("move")} />
          {history}
          <MenuItem icon={<ArchiveIcon />} label="Archive" onClick={() => open("archive")} />
        </PopoverContent>
      </Popover>

      <NewDocDialog projectKey={projectKey} parent={doc} open={dialog === "subpage"} onOpenChange={(o) => setDialog(o ? "subpage" : null)} />
      <MoveDialog
        doc={doc}
        docs={docs}
        open={dialog === "move"}
        pending={pending}
        onOpenChange={(o) => setDialog(o ? "move" : null)}
        onMove={(parentId) =>
          write(async () => {
            const { data } = await api<{ data: Doc }>(`/docs/${doc.id}/move`, {
              method: "POST",
              json: { version: doc.version, parent_id: parentId },
            });
            await mutate(docKey, data, { revalidate: false });
            void mutate(treeKey);
            setDialog(null);
          })
        }
      />

      <Dialog open={dialog === "archive"} onOpenChange={(o) => setDialog(o ? "archive" : null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Archive “{doc.title}”?</DialogTitle>
            <DialogDescription>
              It leaves the docs, and so do the pages under it, until you restore it. Its link keeps working, and you
              can restore it from there.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline">Cancel</Button>} />
            <Button
              disabled={pending}
              onClick={() =>
                write(async () => {
                  const { data } = await api<{ data: Doc }>(`/docs/${doc.id}`, { method: "DELETE" });
                  await mutate(docKey, data, { revalidate: false });
                  await mutate(treeKey);
                  setDialog(null);
                  const parent = docs.find((d) => d.id === doc.parent_id);
                  toast("Page archived", {
                    action: { label: "Undo", onClick: () => void restore() },
                  });
                  router.push(parent ? docHref(projectKey, parent.slug) : `/projects/${projectKey}/docs`);
                })
              }
            >
              Archive
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function MenuItem({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="hover:bg-accent flex items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm [&_svg]:size-4 [&_svg]:opacity-70"
    >
      {icon}
      {label}
    </button>
  );
}

function MoveDialog({
  doc,
  docs,
  open,
  pending,
  onOpenChange,
  onMove,
}: {
  doc: Doc;
  docs: DocSummary[];
  open: boolean;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onMove: (parentId: string | null) => void;
}) {
  const current = doc.parent_id ?? TOP_LEVEL;
  const [target, setTarget] = useState(current);
  const targets = moveTargets(docs, doc.id);
  const items = { [TOP_LEVEL]: "Top level", ...Object.fromEntries(targets.map(({ doc: d }) => [d.id, d.title])) };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (o) setTarget(current);
      }}
    >
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (target !== current) onMove(target === TOP_LEVEL ? null : target);
            else onOpenChange(false);
          }}
        >
          <DialogHeader>
            <DialogTitle>Move “{doc.title}”</DialogTitle>
            <DialogDescription>Pick the page it goes under. Pages under it move with it.</DialogDescription>
          </DialogHeader>
          <Select value={target} items={items} onValueChange={(next) => next && setTarget(next as string)}>
            <SelectTrigger aria-label="Move under" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={TOP_LEVEL}>Top level</SelectItem>
              {targets.map(({ doc: d, depth }) => (
                <SelectItem key={d.id} value={d.id}>
                  <span style={{ paddingLeft: `${(depth + 1) * 0.75}rem` }}>{d.title}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DialogFooter>
            <DialogClose render={<Button variant="outline">Cancel</Button>} />
            <Button type="submit" disabled={pending}>
              Move
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
