import type { Metadata } from "next";
import { Suspense } from "react";
import { DocsHome } from "./doc-page";
import { normalizeSegment, segmentLabel } from "@/lib/client/refs";

export async function generateMetadata({ params }: PageProps<"/projects/[key]/docs">): Promise<Metadata> {
  const { key } = await params;
  return { title: `${segmentLabel(key)} docs · Botlog` };
}

/** The Docs tab with no page picked: the first page, or the empty state. */
export default function DocsPage({ params }: PageProps<"/projects/[key]/docs">) {
  return (
    <Suspense fallback={null}>
      <HomeForKey params={params} />
    </Suspense>
  );
}

async function HomeForKey({ params }: Pick<PageProps<"/projects/[key]/docs">, "params">) {
  const { key } = await params;
  return <DocsHome projectKey={normalizeSegment(key)} />;
}
