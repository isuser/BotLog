import { Suspense } from "react";
import { DocsShell, DocsShellSkeleton } from "./docs-shell";
import { normalizeSegment } from "@/lib/client/refs";

/**
 * The page tree and search live in the layout, so they stay mounted (with what's open and the
 * search) while you move between pages at /projects/[key]/docs/[slug].
 */
export default function DocsLayout({ children, params }: LayoutProps<"/projects/[key]/docs">) {
  return (
    // The key comes from the URL, so the tree renders at request time.
    <Suspense fallback={<DocsShellSkeleton />}>
      <ShellForKey params={params}>{children}</ShellForKey>
    </Suspense>
  );
}

async function ShellForKey({
  params,
  children,
}: Pick<LayoutProps<"/projects/[key]/docs">, "params"> & { children: React.ReactNode }) {
  const { key } = await params;
  return <DocsShell projectKey={normalizeSegment(key)}>{children}</DocsShell>;
}
