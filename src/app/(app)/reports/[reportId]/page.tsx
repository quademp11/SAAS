"use client";

import { useParams } from "next/navigation";
import { ReportScreen } from "@/components/report-screen";

export default function ReportPage() {
  const params = useParams<{ reportId: string }>();
  return <ReportScreen key={params.reportId} reportId={params.reportId} />;
}
