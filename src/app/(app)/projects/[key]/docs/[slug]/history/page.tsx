import type { Metadata } from "next";
import { Suspense } from "react";
import { DocHistory } from "../../doc-history";
import { normalizeSegment, segmentLabel } from "@/lib/client/refs";

export async function generateMetadata({ params }: PageProps<"/projects/[key]/docs/[slug]/history">): Promise<Metadata> {
  const { key, slug } = await params;
  return { title: `History · ${decodeURIComponent(slug)} · ${segmentLabel(key)} docs · Botlog` };
}

export default function DocHistoryPage({ params }: PageProps<"/projects/[key]/docs/[slug]/history">) {
  return (
    // The key and slug come from the URL, so the page renders at request time.
    <Suspense fallback={null}>
      <HistoryForSlug params={params} />
    </Suspense>
  );
}

async function HistoryForSlug({ params }: Pick<PageProps<"/projects/[key]/docs/[slug]/history">, "params">) {
  const { key, slug } = await params;
  return <DocHistory projectKey={normalizeSegment(key)} slug={decodeURIComponent(slug).trim().toLowerCase()} />;
}
