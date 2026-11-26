const STATUS_STYLES: Record<string, string> = {
  on_time:
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300",
  late: "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
};

const STATUS_LABELS: Record<string, string> = {
  on_time: "On time",
  late: "Late",
};

export function StatusBadge({ status }: { status: string }) {
  const style = STATUS_STYLES[status] ?? "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300";
  const label = STATUS_LABELS[status] ?? status;

  return (
    <span
      className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${style}`}
    >
      {label}
    </span>
  );
}
