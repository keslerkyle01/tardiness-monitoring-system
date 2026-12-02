import Image from "next/image";
import type { ReactNode } from "react";
import { SignOutButton } from "@/components/sign-out-button";

type WorkspaceShellProps = {
  title: string;
  roleLabel: string;
  fullName: string | null;
  children: ReactNode;
};

export function WorkspaceShell({
  title,
  roleLabel,
  fullName,
  children,
}: WorkspaceShellProps) {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Image
            src="/lcnhs logo.jpg"
            alt="LCNHS logo"
            width={36}
            height={36}
            priority
            className="h-9 w-9 shrink-0 rounded-lg object-cover"
          />
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold tracking-tight text-slate-900">
              {title}
            </h1>
            <p className="truncate text-xs font-medium text-slate-500">
              {roleLabel}
              {fullName ? ` · ${fullName}` : ""}
            </p>
          </div>
        </div>
        <SignOutButton />
      </header>
      <main className="flex flex-1 flex-col">{children}</main>
    </div>
  );
}
