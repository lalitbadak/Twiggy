"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Genie" },
  { href: "/restaurants", label: "Restaurants" },
  { href: "/orders", label: "Orders" },
  { href: "/profile", label: "Profile" },
] as const;

export function Nav() {
  const path = usePathname();
  return (
    <nav className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4">
      <Link href="/" className="font-display text-lg font-semibold text-white sm:text-xl">
        Twiggy<span className="text-amber">.</span>
      </Link>
      {/* The padding leaves room for the glow and the focus ring inside the scrolling list. */}
      <ul className="-m-1 flex overflow-x-auto p-1 text-[13px] sm:gap-1 sm:text-sm">
        {LINKS.map(({ href, label }) => {
          const active = href === "/" ? path === "/" : path.startsWith(href);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={`block rounded-full px-2 py-1.5 whitespace-nowrap transition sm:px-3.5 ${
                  active
                    ? "bg-linear-to-b from-amber to-ember font-medium text-char " +
                      "shadow-[0_2px_12px_rgb(255_98_31/0.45)]"
                    : "text-muted hover:bg-white/5 hover:text-white"
                }`}
              >
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
