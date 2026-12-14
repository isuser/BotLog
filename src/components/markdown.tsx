"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo } from "react";
import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import useSWR from "swr";
import { MarkdownImage } from "@/components/markdown-image";
import { apiAll } from "@/lib/client/api";
import { isInternalHref, remarkRefLinks, resolveRefHref, type TextRef } from "@/lib/client/ref-links";
import type { Project } from "@/lib/client/types";
import { cn } from "@/lib/utils";

/**
 * Renders task, comment and doc markdown. Raw HTML is never rendered, and rehype-sanitize
 * strips anything outside GitHub's safe list (scripts, event handlers, `javascript:` links).
 * Images load only from our attachment links and https.
 *
 * Task IDs (`BOT-42`) and doc references (`BOT:setup`) in the text link to their pages when
 * the viewer sees the project. Links into the app open in the same tab; others in a new one.
 */
export function Markdown({ children, className }: { children: string; className?: string }) {
  // The projects list is shared through SWR with the projects page and command menu.
  const { data: projects } = useSWR("/projects", (path: string) => apiAll<Project>(path));
  const { key: currentSegment } = useParams<{ key?: string }>();
  const remarkPlugins = useMemo(
    () => [
      remarkGfm,
      [remarkRefLinks, { resolve: (ref: TextRef) => resolveRefHref(ref, { projects: projects ?? [], currentSegment }) }],
    ] satisfies NonNullable<React.ComponentProps<typeof ReactMarkdown>["remarkPlugins"]>,
    [projects, currentSegment],
  );

  return (
    <div
      className={cn(
        "prose prose-sm dark:prose-invert max-w-none break-words",
        "[&_.contains-task-list]:list-none [&_.contains-task-list]:pl-0",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={[rehypeSanitize]}
        components={{
          a: ({ href, title, children }) =>
            isInternalHref(href) ? (
              <Link href={href} title={title}>
                {children}
              </Link>
            ) : (
              <a href={href} title={title} target="_blank" rel="noopener noreferrer nofollow">
                {children}
              </a>
            ),
          img: ({ src, alt, title }) => (
            <MarkdownImage src={typeof src === "string" ? src : undefined} alt={alt} title={title} />
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
