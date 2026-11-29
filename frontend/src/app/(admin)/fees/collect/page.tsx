import { redirect } from "next/navigation";

export default function FeeCollectPage({
  searchParams,
}: {
  searchParams?: { studentId?: string; invoiceId?: string };
}) {
  const qs = new URLSearchParams();
  if (searchParams?.studentId) qs.set("studentId", searchParams.studentId);
  if (searchParams?.invoiceId) qs.set("invoiceId", searchParams.invoiceId);
  const query = qs.toString();
  redirect(query ? `/school/collect-fees?${query}` : "/school/collect-fees");
}
