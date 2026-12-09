"use client";

import dynamic from "next/dynamic";

const StaffTrainingDashboard = dynamic(() => import("./StaffTrainingDashboard"), {
  loading: () => <p className="admin-muted">Loading Training…</p>,
  ssr: false
});

export default function TrainingTabLazy() {
  return <StaffTrainingDashboard />;
}