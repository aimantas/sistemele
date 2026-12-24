import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MailCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router";
import type { FirstRun, MissingPiece } from "@/shared/setup";
import { hasWebsite } from "@/shared/site";
import { BrandLockup } from "../components/BrandLockup";
import { api, ApiError, errorMessage, fieldError } from "../lib/api";
import { useBrandInfo } from "../lib/brand";
import { useSession } from "../lib/session";
import { Button, Field, FormError, Input, Spinner } from "../ui";

/** Where to go after sign-in: only a path inside the admin panel, never another site. */
function safeNext(next: string | null): string {
  return next && /^\/app(\/|\?|$)/u.test(next) && !/[\\]|\/\//u.test(next) ? next : "/app";
}

function AuthFrame({ children }: { children: React.ReactNode }) {
  const brand = useBrandInfo();
  return (
    <main className="grid min-h-dvh place-items-center px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex min-h-9 items-center">
          <BrandLockup brand={brand} size="lg" />
        </div>
        {children}
      </div>
    </main>
  );
}

export function LoginPage() {
  const { user, demo, setup, isLoading } = useSession();
  const [params] = useSearchParams();
  const [email, setEmail] = useState("");
  const request = useMutation({ mutationFn: (value: string) => api.post<{ ok: true; devLink?: string }>("/api/auth/link", { email: value }) });

  if (isLoading) {
    return (
      <AuthFrame>
        <Spinner />
      </AuthFrame>
    );
  }
  if (user) return <Navigate to={safeNext(params.get("next"))} replace />;
  if (demo) return <DemoLogin />;
  if (setup?.missing.length) return <UnfinishedSetup missing={setup.missing} />;

  if (request.isSuccess) return <LinkRequested email={email} devLink={request.data.devLink} setup={setup} onReset={() => request.reset()} />;

  return (
    <AuthFrame>
      <h1 className="text-2xl font-semibold">Sign in</h1>
      <p className="mt-2 text-foreground/80">We email you a one-time link. No password to remember.</p>
      <form
        className="mt-6 grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          request.mutate(email);
        }}
      >
        <Field label="Work email" error={fieldError(request.error, "email")}>
          {(props) => <Input {...props} type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />}
        </Field>
        {request.error && !fieldError(request.error, "email") ? <FormError error={request.error} /> : null}
        <Button type="submit" variant="default" loading={request.isPending}>
          Email me a sign-in link
        </Button>
      </form>
      {setup?.email === "test_sender" ? (
        <p className="mt-4 text-sm text-muted-foreground">The link comes from Resend's test address, so it reaches only the email address of your own Resend account.</p>
      ) : null}
    </AuthFrame>
  );
}

/** Reads the same whether or not the address has access. */
export function LinkRequested({ email, devLink, setup, onReset }: { email: string; devLink?: string; setup?: FirstRun; onReset: () => void }) {
  return (
    <AuthFrame>
      <MailCheck className="mb-4 size-8 text-primary" />
      <h1 className="text-2xl font-semibold">Check your email</h1>
      <p className="mt-2 text-foreground/80">
        If <strong>{email}</strong> has access, a sign-in link is on its way. It works once, for 15 minutes.
      </p>
      {devLink ? (
        <div className="mt-6 rounded-md border border-dashed border-warning/50 bg-warning/10 p-3 text-sm">
          <p className="font-medium text-warning">Local development: email is not configured.</p>
          <a className="mt-1 block font-medium break-all text-primary underline" href={devLink}>
            Open the sign-in link
          </a>
        </div>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">{noEmailHint(setup)}</p>
      )}
      <Button variant="ghost" className="mt-6 -ml-4" onClick={onReset}>
        Use another email
      </Button>
    </AuthFrame>
  );
}

/** The first person has no administrator to ask, so they hear who gets a link and where to look. */
function noEmailHint(setup: FirstRun | undefined): string {
  if (!setup) return "No email after two minutes? Check the spelling, or ask your administrator.";
  if (setup.email === "not_connected") return "Email is not connected here. For an address in ADMIN_EMAILS, the terminal prints the link.";
  return "No email after two minutes? Only an address in ADMIN_EMAILS gets a link, and the Worker's log says why one was not sent.";
}

const MISSING: Record<MissingPiece, string> = {
  ADMIN_EMAILS: "Your own email address. It becomes the owner on the first sign-in.",
  RESEND_API_KEY: "An API key from resend.com. It sends the sign-in link.",
  EMAIL_FROM: "The sender of that email, under vars in wrangler.jsonc.",
  MIGRATIONS: "The database has no tables yet. Run npm run db:migrate:remote, or npm run db:migrate on your computer.",
};

/** Shown while nobody has signed in yet and something the first sign-in needs is missing. */
function UnfinishedSetup({ missing }: { missing: MissingPiece[] }) {
  const queryClient = useQueryClient();
  const check = useMutation({ mutationFn: () => queryClient.refetchQueries({ queryKey: ["session"] }) });
  return (
    <AuthFrame>
      <h1 className="text-2xl font-semibold">Setup is not finished</h1>
      <p className="mt-2 text-foreground/80">Nobody can sign in yet. This installation still needs:</p>
      <dl className="mt-6 grid border-b border-border">
        {missing.map((name) => (
          <div key={name} className="border-t border-border py-3">
            <dt className="font-mono text-sm font-medium">{name}</dt>
            <dd className="mt-1 text-sm text-muted-foreground">{MISSING[name]}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-sm text-muted-foreground">
        On Cloudflare, add secrets in this Worker's Settings → Variables and Secrets. On your computer, they are in <code className="font-mono">.dev.vars</code>; restart <code className="font-mono">npm run dev</code> after a change.
      </p>
      <Button variant="default" className="mt-6 w-full" loading={check.isPending} onClick={() => check.mutate()}>
        Check again
      </Button>
    </AuthFrame>
  );
}

/** Public demo: one button, no email. */
function DemoLogin() {
  const queryClient = useQueryClient();
  const open = useMutation({ mutationFn: () => api.post<{ ok: true }>("/api/auth/demo"), onSuccess: () => queryClient.invalidateQueries({ queryKey: ["session"] }) });
  return (
    <AuthFrame>
      <h1 className="text-2xl font-semibold">Try the demo</h1>
      <p className="mt-2 text-foreground/80">A sample business with customers, products, {hasWebsite ? "quotes, invoices and a website" : "quotes and invoices"}. Change anything: the data resets every hour, and no email is sent.</p>
      <Button variant="default" className="mt-6 w-full" loading={open.isPending || open.isSuccess} onClick={() => open.mutate()}>
        Open the demo
      </Button>
      <FormError error={open.error} />
    </AuthFrame>
  );
}

export function VerifyPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const started = useRef(false);
  const verify = useMutation({
    mutationFn: () => api.post("/api/auth/verify", { token: params.get("token") ?? "" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["session"] });
      navigate("/app", { replace: true });
    },
  });
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    verify.mutate();
  }, [verify]);

  if (!verify.isError) {
    return (
      <AuthFrame>
        <Spinner label="Signing you in" />
      </AuthFrame>
    );
  }
  // Without an answer from the server the link may still be good.
  const refused = verify.error instanceof ApiError && verify.error.status < 500;
  return (
    <AuthFrame>
      <h1 className="text-2xl font-semibold">{refused ? "This link does not work" : "Could not sign you in"}</h1>
      <p className="mt-2 text-foreground/80" role="alert">
        {errorMessage(verify.error)}
      </p>
      <Button variant="default" className="mt-6" onClick={() => (refused ? navigate("/app/login") : verify.mutate())}>
        {refused ? "Request a new link" : "Try again"}
      </Button>
    </AuthFrame>
  );
}
