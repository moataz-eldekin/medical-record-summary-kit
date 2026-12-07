import { TopBar } from "@/components/TopBar";
import { getCurrentUser } from "@/lib/auth";
import { isDemoMode } from "@/lib/config";

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  return (
    <>
      <TopBar demo={isDemoMode()} user={user} />
      <main className="flex flex-1 flex-col">{children}</main>
      <footer className="mx-auto w-full max-w-[1200px] px-6 py-10 text-[14px] text-graphite">
        Built on Sully Text to JSON and Sully M1. Each summary is a draft built only from the facts on the pages, and every sentence cites its page. Conflicts, gaps and pages about another patient are flagged by plain code; the app never picks a side. A person reviews it before it is used; it is not medical or legal advice.
      </footer>
    </>
  );
}
