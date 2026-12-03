"use client";

import { useCallback, useSyncExternalStore, useState, type ReactNode } from "react";
import { AttendanceManager } from "@/components/attendance-manager";
import { AttendanceRecorder } from "@/components/attendance-recorder";
import { AlertsPanel } from "@/components/alerts-panel";
import { AnalyticsDashboard } from "@/components/analytics-dashboard";
import { AuditLogPanel } from "@/components/audit-log-panel";
import { RecorderTodayList } from "@/components/recorder-today-list";
import { ReportsPanel } from "@/components/reports-panel";
import { StudentManager } from "@/components/student-manager";

type TabKey =
  | "entry"
  | "records"
  | "students"
  | "analytics"
  | "alerts"
  | "reports"
  | "audit";

type DashboardTabsProps = {
  role: string;
};

const TAB_KEYS: TabKey[] = [
  "entry",
  "records",
  "students",
  "analytics",
  "alerts",
  "reports",
  "audit",
];

function isTabKey(value: string): value is TabKey {
  return (TAB_KEYS as string[]).includes(value);
}

function readTabFromHash(): TabKey | null {
  const hash = window.location.hash.replace(/^#/, "");
  return isTabKey(hash) ? hash : null;
}

function subscribeToHash(callback: () => void) {
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}

function getHashSnapshot(): TabKey {
  return readTabFromHash() ?? "entry";
}

function getServerHashSnapshot(): TabKey {
  return "entry";
}

const HEADINGS: Record<TabKey, { label: string; title: string; description: string }> = {
  entry: {
    label: "Daily entry",
    title: "Record tardiness",
    description:
      "Look up a student by name, then record a live arrival or encode a past arrival. Minutes late are computed automatically against the 06:00 PHT time-in.",
  },
  records: {
    label: "Records",
    title: "Attendance records",
    description:
      "Review any day's arrivals, correct an encoded time, or void a record. Every change is written to the audit log.",
  },
  students: {
    label: "Students",
    title: "Students",
    description:
      "Register the students to monitor, and keep their grade level and section up to date. Only active students can have arrivals encoded.",
  },
  analytics: {
    label: "Analytics",
    title: "Analytics",
    description:
      "Tardiness frequency, accumulated minutes, and punctuality trends by grade level and section.",
  },
  alerts: {
    label: "Alerts",
    title: "Monitoring alerts",
    description:
      "Students who reached the tardiness threshold or show a consistently increasing trend are flagged for further monitoring.",
  },
  reports: {
    label: "Reports",
    title: "Reports",
    description:
      "Generate individual, section, or overall tardiness reports and download them as PDF or Excel.",
  },
  audit: {
    label: "Audit log",
    title: "Audit log",
    description:
      "Every recorded change to attendance, students, sections, enrollments, settings, rules, and alerts — newest first.",
  },
};

const ICONS: Record<TabKey, ReactNode> = {
  entry: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-5 w-5"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  ),
  records: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-5 w-5"
    >
      <path d="M8 6h11M8 12h11M8 18h11" />
      <path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
    </svg>
  ),
  students: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-5 w-5"
    >
      <circle cx="9" cy="8" r="3.25" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
      <path d="M16 5.5a3.25 3.25 0 0 1 0 6M17.5 19a5.5 5.5 0 0 0-2-4.3" />
    </svg>
  ),
  analytics: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-5 w-5"
    >
      <path d="M4 19V5" />
      <path d="M4 19h16" />
      <path d="M8 19v-6M12.5 19V8M17 19v-9" />
    </svg>
  ),
  alerts: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-5 w-5"
    >
      <path d="M18 8a6 6 0 1 0-12 0c0 4-2 5-2 5h16s-2-1-2-5" />
      <path d="M10.5 20a2 2 0 0 0 3 0" />
    </svg>
  ),
  reports: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-5 w-5"
    >
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
      <path d="M9 13h6M9 17h4" />
    </svg>
  ),
  audit: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-5 w-5"
    >
      <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" />
      <path d="M3.5 4.5V9H8" />
      <path d="M12 8v4.5l3 1.8" />
    </svg>
  ),
};

function CollapseIcon({ collapsed }: { collapsed: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-5 w-5"
    >
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M9 4v16" />
      {collapsed ? (
        <path d="M13.5 10l2 2-2 2" />
      ) : (
        <path d="M15.5 10l-2 2 2 2" />
      )}
    </svg>
  );
}

export function DashboardTabs({ role }: DashboardTabsProps) {
  const isAdmin = role === "admin";
  const hashTab = useSyncExternalStore(
    subscribeToHash,
    getHashSnapshot,
    getServerHashSnapshot,
  );
  const active: TabKey =
    isAdmin || (hashTab !== "records" && hashTab !== "audit")
      ? hashTab
      : "entry";
  const [collapsed, setCollapsed] = useState(false);

  const selectTab = useCallback((key: TabKey) => {
    window.history.replaceState(null, "", `#${key}`);
    window.dispatchEvent(new Event("hashchange"));
  }, []);

  const mainTabs: { key: TabKey; label: string }[] = [
    { key: "entry", label: "Daily entry" },
  ];

  if (isAdmin) {
    mainTabs.push({ key: "records", label: "Records" });
  }

  mainTabs.push(
    { key: "students", label: "Students" },
    { key: "analytics", label: "Analytics" },
    { key: "alerts", label: "Alerts" },
    { key: "reports", label: "Reports" },
  );

  const systemTabs: { key: TabKey; label: string }[] = isAdmin
    ? [{ key: "audit", label: "Audit log" }]
    : [];

  const heading = HEADINGS[active];

  function renderTab(tab: { key: TabKey; label: string }) {
    const selected = active === tab.key;
    return (
      <button
        key={tab.key}
        type="button"
        role="tab"
        aria-selected={selected}
        title={tab.label}
        onClick={() => selectTab(tab.key)}
        className={`relative flex w-full items-center overflow-hidden rounded-lg px-3.5 py-2.5 text-left text-sm font-medium transition-all ${
          selected
            ? "bg-gradient-to-r from-blue-800 via-blue-700 to-red-600 text-white shadow-md shadow-blue-950/20 ring-1 ring-inset ring-white/10"
            : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        }`}
      >
        <span
          className={`flex h-5 w-5 shrink-0 items-center justify-center ${
            selected ? "text-white" : "text-slate-500"
          }`}
        >
          {ICONS[tab.key]}
        </span>
        <span
          aria-hidden={collapsed}
          className={`overflow-hidden whitespace-nowrap transition-[max-width,opacity,margin] duration-200 ease-out ${
            collapsed
              ? "ml-0 max-w-0 opacity-0"
              : "ml-3 max-w-[10rem] opacity-100"
          }`}
        >
          {tab.label}
        </span>
      </button>
    );
  }

  function groupLabel(text: string) {
    return (
      <p
        aria-hidden={collapsed}
        className={`hidden overflow-hidden whitespace-nowrap text-xs font-medium uppercase tracking-wide text-slate-500 transition-[max-height,opacity,margin] duration-200 ease-out lg:block ${
          collapsed
            ? "mb-0 mt-0 max-h-0 opacity-0"
            : "mb-2 mt-5 max-h-6 pl-3.5 opacity-100"
        }`}
      >
        {text}
      </p>
    );
  }

  return (
    <div className="flex min-h-[calc(100vh-4rem)] flex-1 items-stretch">
      <aside
        className={`sticky top-16 h-[calc(100vh-4rem)] shrink-0 self-start overflow-y-auto overflow-x-hidden border-r border-slate-200 bg-white transition-[width] duration-200 ease-out w-16 ${
          collapsed ? "lg:w-16" : "lg:w-60"
        }`}
      >
        <div className="flex h-full flex-col px-2 py-4">
          <nav
            role="tablist"
            aria-label="Workspace sections"
            aria-orientation="vertical"
            className="flex flex-col gap-1"
          >
            {mainTabs.map(renderTab)}

            {systemTabs.length > 0 && (
              <>
                {groupLabel("System")}
                {systemTabs.map(renderTab)}
              </>
            )}
          </nav>

          <div className="mt-auto hidden border-t border-slate-200 pt-2 lg:block">
            <button
              type="button"
              onClick={() => setCollapsed((value) => !value)}
              aria-expanded={!collapsed}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="flex w-full items-center overflow-hidden rounded-lg px-3.5 py-2.5 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center text-slate-500">
                <CollapseIcon collapsed={collapsed} />
              </span>
              <span
                aria-hidden={collapsed}
                className={`overflow-hidden whitespace-nowrap transition-[max-width,opacity,margin] duration-200 ease-out ${
                  collapsed
                    ? "ml-0 max-w-0 opacity-0"
                    : "ml-3 max-w-[10rem] opacity-100"
                }`}
              >
                Collapse
              </span>
            </button>
          </div>
        </div>
      </aside>

      <div className="relative min-w-0 flex-1">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden"
          style={{
            backgroundImage: [
              "radial-gradient(60rem 40rem at 105% -10%, rgba(220,38,38,0.22), transparent 62%)",
              "radial-gradient(55rem 45rem at -10% 112%, rgba(30,64,175,0.20), transparent 62%)",
              "linear-gradient(115deg, transparent 42%, rgba(220,38,38,0.10) 54%, rgba(30,64,175,0.12) 68%, transparent 84%)",
              "linear-gradient(135deg, #ffffff 0%, #eef4ff 48%, #dbeafe 100%)",
            ].join(", "),
          }}
        />

        <div className="relative mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="border-b border-slate-200/80 pb-4">
            <div className="mb-2 flex items-center gap-2">
              <span className="h-1.5 w-8 rounded-full bg-gradient-to-r from-red-600 to-blue-700" />
              <span className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-700">
                {heading.label}
              </span>
            </div>
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
              {heading.title}
            </h2>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">
              {heading.description}
            </p>
          </div>

          <div className="mt-5">
            {active === "entry" && (
              <>
                <AttendanceRecorder />
                <RecorderTodayList />
              </>
            )}

            {active === "records" && isAdmin && <AttendanceManager />}

            {active === "students" && <StudentManager />}

            {active === "analytics" && <AnalyticsDashboard />}

            {active === "alerts" && <AlertsPanel role={role} />}

            {active === "reports" && <ReportsPanel />}

            {active === "audit" && isAdmin && <AuditLogPanel />}
          </div>
        </div>
      </div>
    </div>
  );
}
