import { notFound } from "next/navigation";

import { WorkshopPreview } from "./view";

// Dev-only: preview the minimal app-birth surface (`AppBirthMinimalGrid`),
// with an optional toggle to compare against the previous workshop.
export default async function WorkshopPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ tema?: string; paso?: string; diseno?: string }>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  const { tema, paso, diseno } = await searchParams;
  const step = paso !== undefined && /^\d+$/.test(paso) ? Number(paso) : null;
  return (
    <WorkshopPreview
      dark={tema === "oscuro"}
      step={step}
      initialDesign={diseno === "workshop" ? "workshop" : "minimal-grid"}
    />
  );
}
