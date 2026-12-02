import React, { Suspense } from "react";
import type { Metadata } from "next";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = {
  title: "Login — Flake",
  description:
    "Log ind eller opret en konto hos Flake for at få adgang til shops, live Meta-annoncer og AI-analyser.",
};

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="fixed inset-0 flex items-center justify-center bg-[#F7F8FA] text-[13px] font-medium text-[#667085]">
          Indlæser...
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
