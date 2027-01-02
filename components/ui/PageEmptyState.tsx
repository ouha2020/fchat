import type { ReactNode } from "react";

export default function PageEmptyState({ icon, title, description, children }: {
  icon: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-1 items-center justify-center py-8">
      <section className="flex w-full max-w-md flex-col items-center rounded-2xl bg-white px-6 py-10 text-center ring-1 ring-slate-200/70">
        <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-50 text-brand-700" aria-hidden="true">
          {icon}
        </div>
        <h2 className="text-base font-bold text-ink">{title}</h2>
        {description && <p className="mt-2 max-w-[260px] whitespace-pre-line text-balance text-sm leading-relaxed text-slate-600">{description}</p>}
        {children && <div className="mt-6 grid w-full max-w-[220px] gap-2">{children}</div>}
      </section>
    </div>
  );
}
