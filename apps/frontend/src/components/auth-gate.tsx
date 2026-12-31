import {
  Fragment,
  FormEvent,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Eye, EyeOff, LockKeyhole, Mail, UserRound } from "lucide-react";
import { Brand } from "./workspace-shell";
import { supabase } from "@/lib/supabase";
import { setAuthTokenGetter } from "@workspace/api-client-react";

export function AuthGate({ children }: { children: ReactNode }) {
  const [session, setSession] =
    useState<
      Awaited<
        ReturnType<NonNullable<typeof supabase>["auth"]["getSession"]>
      >["data"]["session"]
    >(null);
  const [loading, setLoading] = useState(Boolean(supabase));
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!supabase) return;
    setAuthTokenGetter(
      async () =>
        (await supabase!.auth.getSession()).data.session?.access_token ?? null,
    );
    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (error) setError("Your session expired. Sign in again.");
        setSession(data.session);
      })
      .catch(() => setError("Could not restore your session. Sign in again."))
      .finally(() => setLoading(false));
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) =>
      setSession(nextSession),
    );
    return () => data.subscription.unsubscribe();
  }, []);

  if (!supabase)
    return (
      <main className="min-h-screen grid place-items-center bg-background px-6 text-foreground">
        <section
          role="alert"
          className="surface-panel max-w-lg p-8 rounded-2xl"
        >
          <p className="eyebrow text-primary">FaultLine · Workspace setup</p>
          <h1 className="mt-3 text-2xl font-semibold">
            Sign-in is unavailable
          </h1>
          <p className="mt-3 text-sm text-muted-foreground">
            Configure the Supabase project URL and publishable key, then rebuild
            the frontend to enable workspace access.
          </p>
        </section>
      </main>
    );
  if (loading)
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">
        Loading workspace…
      </div>
    );
  if (session) return <Fragment key={session.user.id}>{children}</Fragment>;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      setError("");
      setMessage("");
      const result =
        mode === "sign-in"
          ? await supabase!.auth.signInWithPassword({ email, password })
          : await supabase!.auth.signUp({
              email,
              password,
              options: { data: { display_name: name.trim() } },
            });
      if (result.error) setError(result.error.message);
      else if (mode === "sign-up" && !result.data.session)
        setMessage("Check your email to confirm your account.");
    } catch {
      setError(
        "Sign-in service unavailable. Check your connection and try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-5 py-12">
      <div className="grid w-full max-w-[450px] lg:max-w-[990px] lg:grid-cols-2 bg-card border rounded-3xl overflow-hidden shadow-xl shadow-foreground/[.04]">
        <aside className="trial-promo text-white p-12 hidden lg:flex flex-col justify-between gap-12">
          <Brand />
          <div>
            <p className="text-orange-300 uppercase tracking-widest font-mono text-xs">
              API resilience testing
            </p>
            <h2 className="mt-4 text-[39px] font-bold tracking-[-.045em] leading-[1.12]">
              See how your client
              <br />
              handles an outage.
            </h2>
            <p className="text-sm text-slate-300 mt-5 leading-6 max-w-xs">
              Send a sequence of failures and measure how long your application
              takes to recover.
            </p>
          </div>
          <figure className="p-5 rounded-xl border border-white/15 bg-black/15">
            <figcaption className="text-xs text-slate-300 mb-5">
              Example retry sequence
            </figcaption>
            <ol className="flex items-center justify-between text-sm font-mono font-semibold">
              {["503", "503", "200"].map((code, i) => (
                <li
                  key={i}
                  className={i === 2 ? "" : "flex items-center flex-1"}
                >
                  <span
                    className={
                      "rounded-md border px-3 py-2 " +
                      (i === 2
                        ? "text-emerald-300 bg-emerald-400/10 border-emerald-400/25"
                        : "text-orange-300 bg-orange-400/10 border-orange-400/25")
                    }
                  >
                    {code}
                  </span>
                  {i < 2 && (
                    <span className="flex-1 border-t border-dashed border-white/40 mx-2" />
                  )}
                </li>
              ))}
            </ol>
          </figure>
        </aside>
        <form
          onSubmit={submit}
          className="w-full self-center p-6 sm:p-10 lg:p-12"
        >
          <div className="mb-8">
            <div className="mb-8 lg:hidden">
              <Brand />
            </div>
            <h1 className="mt-3 text-[28px] font-bold tracking-[-.04em]">
              {mode === "sign-in"
                ? "Sign in to your workspace"
                : "Create your workspace account"}
            </h1>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Manage simulations, review executions and test retry policies.
            </p>
          </div>
          {mode === "sign-up" && (
            <label className="mb-4 block text-xs font-semibold">
              Name
              <div className="relative mt-2">
                <UserRound
                  className="absolute left-3 top-3 text-muted-foreground"
                  size={16}
                />
                <input
                  required
                  autoComplete="name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  className="h-11 w-full rounded-lg border border-border bg-background pl-10 pr-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
                  placeholder="Your name"
                />
              </div>
            </label>
          )}
          <label className="block text-xs font-semibold">
            Email
            <div className="relative mt-2">
              <Mail
                className="absolute left-3 top-3 text-muted-foreground"
                size={16}
              />
              <input
                required
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="h-11 w-full rounded-lg border border-border bg-background pl-10 pr-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
                placeholder="you@company.com"
              />
            </div>
          </label>
          <label className="mt-4 block text-xs font-semibold">
            Password
            <div className="relative mt-2">
              <LockKeyhole
                className="absolute left-3 top-3 text-muted-foreground"
                size={16}
              />
              <input
                required
                autoComplete={
                  mode === "sign-in" ? "current-password" : "new-password"
                }
                minLength={mode === "sign-up" ? 8 : undefined}
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="h-11 w-full rounded-lg border border-border bg-background pl-10 pr-11 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
                placeholder={
                  mode === "sign-up" ? "At least 8 characters" : "Your password"
                }
              />
              <button
                type="button"
                aria-label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword((value) => !value)}
                className="absolute right-2 top-1.5 rounded-md p-2 text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </label>
          {error && (
            <p role="alert" className="mt-4 text-xs text-destructive">
              {error}
            </p>
          )}
          {message && (
            <p role="status" className="mt-4 text-xs text-primary">
              {message}
            </p>
          )}
          <button
            type="submit"
            disabled={submitting}
            className="mt-7 h-11 w-full fl-action"
          >
            {submitting
              ? "Please wait…"
              : mode === "sign-in"
                ? "Sign in"
                : "Create account"}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => {
              setMessage("");
              setError("");
              setPassword("");
              setMode(mode === "sign-in" ? "sign-up" : "sign-in");
              setShowPassword(false);
            }}
            className="mt-5 w-full text-xs text-muted-foreground hover:text-foreground"
          >
            {mode === "sign-in"
              ? "Need an account? Create one"
              : "Already have an account? Sign in"}
          </button>
        </form>
      </div>
    </main>
  );
}
