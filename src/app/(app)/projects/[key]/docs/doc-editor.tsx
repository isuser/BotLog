"use client";

import { CopyIcon, EyeIcon, PencilIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useSWRConfig } from "swr";
import { AddImageButton, useImageUploads } from "@/components/image-uploads";
import { Markdown } from "@/components/markdown";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage, isConflict } from "@/lib/client/api";
import type { Doc } from "@/lib/client/types";
import { cn } from "@/lib/utils";

const BODY_MAX = 500_000;
const LEAVE_MESSAGE = "You have unsaved changes on this page. Leave without saving?";

/**
 * Edits a doc's title and Markdown, with a preview and image paste, drop or pick. Saves send
 * the version the edit started from, so someone else's change in between is a conflict: the
 * page reloads underneath and the draft stays, so nothing typed is lost.
 */
export function DocEditor({ doc, docKey, treeKey, onDone }: { doc: Doc; docKey: string; treeKey: string; onDone: () => void }) {
  const { mutate } = useSWRConfig();
  const [title, setTitle] = useState(doc.title);
  const [body, setBody] = useState(doc.body);
  const [base, setBase] = useState(doc);
  const [conflict, setConflict] = useState(false);
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const images = useImageUploads(`/docs/${doc.id}`, (update) => setBody(update));

  const dirty = title !== base.title || body !== base.body;
  useLeaveWarning(dirty);

  async function save() {
    if (saving || images.uploading) return;
    if (!title.trim()) return setError("Give the page a title.");
    if (!dirty && !conflict) return onDone();
    setSaving(true);
    setError(null);
    try {
      const changes = {
        ...(title.trim() !== base.title ? { title: title.trim() } : {}),
        ...(body !== base.body ? { body } : {}),
      };
      // With nothing different from the latest version (after a conflict), saving is just closing.
      const saved = Object.keys(changes).length
        ? (await api<{ data: Doc }>(`/docs/${doc.id}`, { method: "PATCH", json: { version: base.version, ...changes } })).data
        : base;
      await mutate(docKey, saved, { revalidate: false });
      void mutate(treeKey);
      onDone();
    } catch (e) {
      if (isConflict(e)) {
        // Reload the page underneath; the draft stays. Saving again replaces their version.
        const latest = await mutate<Doc>(docKey);
        if (latest) setBase(latest);
        setConflict(true);
        toast("This doc was updated, reloaded");
      } else {
        setError(errorMessage(e));
      }
    } finally {
      setSaving(false);
    }
  }

  function cancel() {
    if (dirty && !window.confirm("Discard your changes to this page?")) return;
    onDone();
  }

  async function copyDraft() {
    try {
      await navigator.clipboard.writeText(body);
      toast("Your text is copied");
    } catch {
      toast.error("Couldn't copy. Select the text and copy it yourself.");
    }
  }

  return (
    <form
      className="flex flex-col gap-3"
      aria-label="Edit page"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void save();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancel();
        }
      }}
    >
      {conflict && (
        <Alert>
          <AlertDescription className="flex flex-col gap-2">
            <span>
              Someone changed this page while you were editing, and it was reloaded. Your text is still here: saving now
              replaces their version with yours. To keep both, copy your text, cancel, and merge it into the new
              version.
            </span>
            <span className="flex gap-2">
              <Button type="button" size="sm" variant="outline" onClick={copyDraft}>
                <CopyIcon /> Copy my text
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setTitle(base.title);
                  setBody(base.body);
                  setConflict(false);
                }}
              >
                Use their version
              </Button>
            </span>
          </AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="danger">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Input
        aria-label="Title"
        value={title}
        maxLength={500}
        disabled={saving}
        onChange={(e) => setTitle(e.target.value)}
        className="font-display h-auto py-1.5 text-2xl font-bold md:text-2xl"
      />

      <div className="flex items-center gap-1" role="tablist" aria-label="Editor view">
        <ViewTab active={!preview} onClick={() => setPreview(false)} icon={<PencilIcon />} label="Write" />
        <ViewTab active={preview} onClick={() => setPreview(true)} icon={<EyeIcon />} label="Preview" />
      </div>

      {preview ? (
        <div className="min-h-64 rounded-md border px-4 py-3">
          {body.trim() ? (
            <Markdown className="prose-base">{body}</Markdown>
          ) : (
            <p className="text-muted-foreground text-sm italic">Nothing to preview yet.</p>
          )}
        </div>
      ) : (
        <Textarea
          {...images.textareaProps}
          aria-label="Page text"
          autoFocus
          value={body}
          maxLength={BODY_MAX}
          placeholder="Write in Markdown: # headings, **bold**, - lists, `code`, [links](https://…). Paste or drop images."
          disabled={saving}
          onChange={(e) => setBody(e.target.value)}
          className="min-h-[50vh] font-mono text-sm md:text-sm"
        />
      )}

      <div className="flex items-center justify-end gap-2">
        <AddImageButton uploads={images} disabled={saving || preview} />
        <span className="text-muted-foreground mr-auto hidden text-xs sm:inline">
          Markdown · ⌘/Ctrl + Enter to save · Esc to cancel
        </span>
        <Button type="button" variant="ghost" size="sm" onClick={cancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={saving || images.uploading}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}

function ViewTab({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm [&_svg]:size-3.5",
        active ? "bg-muted text-foreground font-medium" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {icon}
      {label}
    </button>
  );
}

/**
 * While `dirty`, asks before leaving: closing or reloading the tab (the browser's own prompt)
 * and following a link in the app. The App Router can't block navigation, so links are
 * caught as they're clicked.
 */
function useLeaveWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.target === "_blank") return;
      if (new URL(link.href).origin !== window.location.origin) return;
      if (!window.confirm(LEAVE_MESSAGE)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", click, true);
    };
  }, [dirty]);
}
