"use client";

import { useState } from "react";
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

export function DashboardTabs({ role }: DashboardTabsProps) {
  const isAdmin = role === "admin";
  const [active, setActive] = useState<TabKey>("entry");

  const tabs: { key: TabKey; label: string }[] = [
    { key: "entry", label: "Daily entry" },
    { key: "students", label: "Students" },
    { key: "analytics", label: "Analytics" },
    { key: "alerts", label: "Alerts" },
    { key: "reports", label: "Reports" },
  ];

  if (isAdmin) {
    tabs.splice(1, 0, { key: "records", label: "Records" });
    tabs.push({ key: "audit", label: "Audit log" });
  }

  return (
    <div>
      <div
        role="tablist"
        className="flex flex-wrap gap-2 border-b border-black/10 pb-3 dark:border-white/10"
      >
        {tabs.map((tab) => {
          const selected = active === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActive(tab.key)}
              className={
                selected
                  ? "rounded-md bg-foreground px-3 py-1.5 text-sm font-medium text-background"
                  : "rounded-md border border-black/15 px-3 py-1.5 text-sm font-medium transition-colors hover:bg-black/[.04] dark:border-white/20 dark:hover:bg-white/[.06]"
              }
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="mt-5">
        {active === "entry" && (
          <>
            <h2 className="text-base font-semibold">Record tardiness</h2>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Look up a student by school ID, then record a live arrival or encode
              a past arrival. Minutes late are computed automatically against the
              06:00 PHT time-in.
            </p>
            <AttendanceRecorder />
            <RecorderTodayList />
          </>
        )}

        {active === "records" && isAdmin && (
          <>
            <h2 className="text-base font-semibold">Attendance records</h2>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Review any day&apos;s arrivals, correct an encoded time, or void a
              record. Every change is written to the audit log.
            </p>
            <AttendanceManager />
          </>
        )}

        {active === "students" && (
          <>
            <h2 className="text-base font-semibold">Students</h2>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Register the students to monitor, and keep their grade level and
              section up to date. Only active students can have arrivals encoded.
            </p>
            <StudentManager />
          </>
        )}

        {active === "analytics" && (
          <>
            <h2 className="text-base font-semibold">Analytics</h2>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Tardiness frequency, accumulated minutes, and punctuality trends by
              grade level and section.
            </p>
            <AnalyticsDashboard />
          </>
        )}

        {active === "alerts" && (
          <>
            <h2 className="text-base font-semibold">Monitoring alerts</h2>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Students who reached the tardiness threshold or show a consistently
              increasing trend are flagged for further monitoring.
            </p>
            <AlertsPanel role={role} />
          </>
        )}

        {active === "reports" && (
          <>
            <h2 className="text-base font-semibold">Reports</h2>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Generate individual, section, or overall tardiness reports and
              download them as PDF or Excel.
            </p>
            <ReportsPanel />
          </>
        )}

        {active === "audit" && isAdmin && (
          <>
            <h2 className="text-base font-semibold">Audit log</h2>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Every recorded change to attendance, students, sections,
              enrollments, settings, rules, and alerts — newest first.
            </p>
            <AuditLogPanel />
          </>
        )}
      </div>
    </div>
  );
}
