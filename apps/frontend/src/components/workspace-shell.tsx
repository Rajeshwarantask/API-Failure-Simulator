import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import {
  Activity,
  ChevronRight,
  FlaskConical,
  GitBranch,
  LayoutDashboard,
  Menu,
  Moon,
  PanelLeft,
  Search,
  Settings2,
  SlidersHorizontal,
  Sun,
  X,
} from "lucide-react";
import {
  useListSimulations,
  useReadinessCheck,
  getReadinessCheckQueryKey,
  getListSimulationsQueryKey,
} from "@workspace/api-client-react";

const navigation = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/simulations", label: "Simulations", icon: SlidersHorizontal },
  { href: "/recovery", label: "Recovery", icon: GitBranch },
  { href: "/trials", label: "Retry Lab", icon: FlaskConical },
  { href: "/settings", label: "Settings", icon: Settings2 },
];

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link
      href="/"
      aria-label="FaultLine home"
      data-testid="link-home"
      className="flex items-center gap-2.5 font-extrabold tracking-[-.045em] text-xl"
    >
      <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="10" fill="hsl(var(--primary))" />
        <path
          d="M4 17h6l4-10 4 18 4-10h6"
          stroke="white"
          fill="none"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {!compact && <>FaultLine</>}
    </Link>
  );
}

function Finder({ close }: { close: () => void }) {
  const { data = [] } = useListSimulations({
    query: { queryKey: getListSimulationsQueryKey() },
  });
  const [text, setText] = useState("");
  const [, go] = useLocation();
  const results = [
    ...navigation,
    ...data.map((s) => ({
      href: "/simulations/" + s.id,
      label: s.name,
      icon: Activity,
    })),
  ]
    .filter((s) => s.label.toLowerCase().includes(text.trim().toLowerCase()))
    .slice(0, 12);
  return (
    <div className="w-[min(520px,90vw)] bg-card text-foreground">
      <form
        className="flex items-center gap-3 p-4 border-b"
        onSubmit={(event) => {
          event.preventDefault();
          if (results[0]) {
            go(results[0].href);
            close();
          }
        }}
      >
        <Search size={18} />
        <input
          autoFocus
          aria-label="Search workspace"
          className="min-w-0 flex-1 text-sm outline-none"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Find a page or simulation…"
        />
        <button type="button" onClick={close} aria-label="Close search">
          <X size={18} />
        </button>
      </form>
      <div className="p-2 max-h-[60vh] overflow-auto">
        {results.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            onClick={close}
            className="flex items-center gap-3 p-3 text-sm hover:bg-secondary focus:bg-secondary rounded-lg"
          >
            <Icon size={16} className="text-primary" />
            <span className="truncate">{label}</span>
            <ChevronRight size={14} className="ml-auto" />
          </Link>
        ))}
        {!results.length && <p className="text-sm p-4">No matches</p>}
      </div>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const [mobile, setMobile] = useState(false);
  const [compact, setCompact] = useState(false);
  const [dark, setDark] = useState(
    () => localStorage.getItem("faultline-theme") === "dark",
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState(false);
  const ready = useReadinessCheck({
    query: {
      queryKey: getReadinessCheckQueryKey(),
      refetchInterval: 30000,
      retry: false,
    },
  });
  const active = navigation.find(
    (n) => location === n.href || location.startsWith(n.href + "/"),
  );
  const collapsed = compact && !mobile;
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("faultline-theme", dark ? "dark" : "light");
    return () => document.documentElement.classList.remove("dark");
  }, [dark]);
  useEffect(() => {
    setMobile(false);
    window.scrollTo(0, 0);
  }, [location]);
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearch(true);
      }
      if (e.key === "Escape") setMobile(false);
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  useEffect(() => {
    if (search) dialog.current?.showModal();
  }, [search]);
  const state = ready.isError
    ? "Unavailable"
    : ready.data?.status === "ok"
      ? "Ready"
      : "Checking";
  return (
    <div className="min-h-dvh text-foreground bg-background">
      <a href="#workspace" className="sr-only focus:not-sr-only">
        Skip navigation
      </a>
      {mobile && (
        <button
          className="fixed inset-0 bg-black/30 z-40 md:hidden"
          aria-label="Close menu"
          onClick={() => setMobile(false)}
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 border-r bg-sidebar flex flex-col ${collapsed ? "w-[74px]" : "w-[222px]"} ${mobile ? "" : "hidden md:flex"}`}
      >
        <div className="h-16 flex items-center px-5 border-b">
          <Brand compact={collapsed} />
          <button
            className="ml-auto md:hidden"
            aria-label="Close navigation"
            onClick={() => setMobile(false)}
          >
            <X size={18} />
          </button>
        </div>
        <nav className="p-3 flex flex-col gap-1 mt-5" aria-label="Workspace">
          {!collapsed && (
            <p className="eyebrow px-3 pb-2 text-muted-foreground">Workspace</p>
          )}
          {navigation.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              title={label}
              aria-label={label}
              data-testid={"link-nav-" + label.toLowerCase().replace(" ", "-")}
              href={href}
              onClick={() => setMobile(false)}
              aria-current={active?.href === href ? "page" : undefined}
              className={`flex items-center rounded-lg gap-3 py-3 text-[13px] font-semibold ${collapsed ? "justify-center" : "px-3"} ${active?.href === href ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-muted-foreground hover:bg-secondary hover:text-foreground"}`}
            >
              <Icon size={17} />
              {!collapsed && label}
            </Link>
          ))}
        </nav>
        <div
          className="mt-auto p-4 border-t flex gap-2 items-center text-xs text-muted-foreground"
          title={"API " + state}
        >
          <span
            className={`rounded-full size-2 ${state === "Ready" ? "bg-emerald-500" : "bg-primary"}`}
          />
          {!collapsed && <>API · {state}</>}
          <button
            className="hidden md:block ml-auto"
            title="Toggle sidebar"
            aria-label="Toggle sidebar"
            onClick={() => setCompact(!compact)}
          >
            <PanelLeft size={16} />
          </button>
        </div>
      </aside>
      <div className={compact ? "md:ml-[74px]" : "md:ml-[222px]"}>
        <header className="sticky top-0 z-30 h-16 bg-card/95 backdrop-blur border-b flex items-center gap-3 px-4 sm:px-8">
          <button
            className="md:hidden"
            aria-label="Open navigation"
            onClick={() => setMobile(true)}
          >
            <Menu size={20} />
          </button>
          <div className="md:hidden">
            <Brand />
          </div>
          <div className="hidden md:flex gap-3 items-center text-xs font-semibold">
            <span className="text-muted-foreground">Workspace</span>
            <ChevronRight size={14} className="text-muted-foreground" />
            {active?.label ?? "Executions"}
          </div>
          <button
            aria-label="Search"
            className="ml-auto flex gap-3 items-center rounded-lg sm:border px-3 py-2 text-xs text-muted-foreground hover:bg-secondary"
            onClick={() => setSearch(true)}
          >
            <Search size={15} />
            <span className="hidden sm:inline">Find a simulation</span>
            <kbd className="hidden lg:inline text-[10px] border rounded px-1">
              Ctrl K
            </kbd>
          </button>
          <button
            aria-label="Toggle dark mode"
            aria-pressed={dark}
            onClick={() => setDark(!dark)}
            className="rounded-lg p-2 hover:bg-secondary"
          >
            {dark ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </header>
        <main id="workspace" className="app-grid min-h-[calc(100dvh-64px)]">
          <div className="page-enter mx-auto max-w-[1460px] px-4 py-6 sm:px-8 lg:py-8">
            {children}
          </div>
        </main>
      </div>
      <dialog
        aria-label="Find a page or simulation"
        className="m-auto rounded-xl shadow-xl backdrop:bg-black/40"
        ref={dialog}
        onClose={() => setSearch(false)}
      >
        {search && <Finder close={() => dialog.current?.close()} />}
      </dialog>
    </div>
  );
}
