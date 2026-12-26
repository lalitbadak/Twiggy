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
    <nav className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
      <Link href="/" className="font-display text-xl font-semibold">
        Twiggy<span className="text-amber">.</span>
      </Link>
      <ul className="flex overflow-x-auto text-sm sm:gap-1">
        {LINKS.map(({ href, label }) => {
          const active = href === "/" ? path === "/" : path.startsWith(href);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={`block rounded-full px-2 py-1.5 whitespace-nowrap transition-colors sm:px-3 ${
                  active ? "bg-amber text-char" : "text-muted hover:text-cream"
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
