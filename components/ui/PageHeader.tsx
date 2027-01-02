import Link from "next/link";
import { ArrowLeftIcon } from "@heroicons/react/24/outline";
import type { ReactNode } from "react";
import type { membersOrigin, pageOrigin } from "@/lib/pageOrigin";

type PageOrigin = ReturnType<typeof pageOrigin | typeof membersOrigin>["href"];

export function PageBackLink({ href, label }: { href: PageOrigin | "/"; label: string }) {
  return (
    <Link href={href} className="tool-icon-button !bg-white" aria-label={label} data-page-back>
      <ArrowLeftIcon className="tool-icon" aria-hidden="true" />
    </Link>
  );
}

export default function PageHeader({ title, backLabel, backHref = "/chat", avatar, subtitle, action }: {
  title: string;
  backLabel?: string;
  backHref?: PageOrigin;
  avatar?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="mb-5 flex min-h-11 items-center gap-3">
      {backLabel && <PageBackLink href={backHref} label={backLabel} />}
      {avatar}
      <div className="min-w-0 flex-1">
        <h1 className="page-title [overflow-wrap:anywhere]">{title}</h1>
        {subtitle ? <p className="mt-1 break-words text-xs leading-5 text-slate-500">{subtitle}</p> : null}
      </div>
      {action}
    </header>
  );
}
