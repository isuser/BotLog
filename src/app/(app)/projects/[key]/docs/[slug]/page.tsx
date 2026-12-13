import type { Metadata } from "next";
import { Suspense } from "react";
import { DocPage } from "../doc-page";
import { normalizeSegment, segmentLabel } from "@/lib/client/refs";

export async function generateMetadata({ params }: PageProps<"/projects/[key]/docs/[slug]">): Promise<Metadata> {
  const { key, slug } = await params;
  return { title: `${decodeURIComponent(slug)} · ${segmentLabel(key)} docs · Botlog` };
}

export default function DocSlugPage({ params }: PageProps<"/projects/[key]/docs/[slug]">) {
  return (
    // The key and slug come from the URL, so the page renders at request time.
    <Suspense fallback={null}>
      <DocForSlug params={params} />
    </Suspense>
  );
}

async function DocForSlug({ params }: Pick<PageProps<"/projects/[key]/docs/[slug]">, "params">) {
  const { key, slug } = await params;
  return <DocPage projectKey={normalizeSegment(key)} slug={decodeURIComponent(slug).trim().toLowerCase()} />;
}
