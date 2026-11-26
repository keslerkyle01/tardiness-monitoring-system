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
      <header className="flex items-center justify-between border-b border-black/10 px-6 py-4 dark:border-white/10">
        <div>
          <h1 className="text-lg font-semibold">{title}</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {roleLabel}
            {fullName ? ` · ${fullName}` : ""}
          </p>
        </div>
        <SignOutButton />
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
        {children}
      </main>
    </div>
  );
}
