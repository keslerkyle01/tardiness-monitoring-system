const STATUS_STYLES: Record<string, string> = {
  on_time: "border-blue-200 bg-blue-50 text-blue-700",
  late: "border-red-200 bg-red-50 text-red-700",
};

const STATUS_LABELS: Record<string, string> = {
  on_time: "On time",
  late: "Late",
};

export function StatusBadge({ status }: { status: string }) {
  const style =
    STATUS_STYLES[status] ??
    "border-slate-200 bg-slate-50 text-slate-600";
  const label = STATUS_LABELS[status] ?? status;

  return (
    <span
      className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-medium ${style}`}
    >
      {label}
    </span>
  );
}
