type LoadingStateProps = {
  label: string;
  className?: string;
};

export function LoadingState({ label, className = "" }: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex items-center gap-3 rounded-2xl border border-white/70 bg-white/80 px-5 py-4 text-sm text-slate-600 shadow-lg shadow-blue-950/5 ${className}`}
    >
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-blue-200 border-t-blue-700" />
      {label}
    </div>
  );
}

type LoadingTableRowProps = {
  colSpan: number;
  label: string;
};

export function LoadingTableRow({ colSpan, label }: LoadingTableRowProps) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-6">
        <div className="flex items-center justify-center gap-3 text-sm text-slate-600">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-blue-200 border-t-blue-700" />
          {label}
        </div>
      </td>
    </tr>
  );
}
