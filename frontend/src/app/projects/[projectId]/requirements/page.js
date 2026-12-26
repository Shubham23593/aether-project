"use client";

import { useEffect } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { LoadingSkeleton } from "../../../../components/StateViews";

// Preserves backward compatibility for bookmarks to /projects/:id/requirements
export default function LegacyRequirementsRedirect() {
  const { projectId } = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    const view = searchParams.get("tab") === "graph" ? "intent-graph" : "requirements";
    router.replace(`/projects/${projectId}?view=${view}`);
  }, [projectId, router, searchParams]);

  return (
    <main className="page-center">
      <div style={{ width: "min(480px, 90vw)" }}><LoadingSkeleton rows={3} height={54} /></div>
    </main>
  );
}
