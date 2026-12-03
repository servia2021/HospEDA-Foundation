import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { acceptTeamInvite } from "@/lib/team.functions";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/convite")({
  ssr: false,
  validateSearch: z.object({ token: z.string().optional() }),
  head: () => ({
    meta: [
      { title: "Aceitar convite — HOSPEDA" },
      { name: "description", content: "Aceite o convite para entrar na equipa de uma hospedaria no HOSPEDA." },
      { property: "og:title", content: "Aceitar convite — HOSPEDA" },
      { property: "og:description", content: "Entre na equipa da sua hospedaria no HOSPEDA." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: InvitePage,
});

function InvitePage() {
  const { token } = Route.useSearch();
  const accept = useServerFn(acceptTeamInvite);
  const [email, setEmail] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loginEmail, setLoginEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"entrar" | "criar">("entrar");

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      setEmail(data.user?.email ?? null);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_e, session) => {
      setEmail(session?.user?.email ?? null);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  async function onAccept() {
    if (!token) return;
    setBusy(true);
    try {
      await accept({ data: { token } });
      toast.success("Convite aceite. Bem-vindo à equipa.");
      window.location.assign("/dashboard");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível aceitar o convite.");
    } finally {
      setBusy(false);
    }
  }

  async function onLogin(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      if (mode === "entrar") {
        const { error } = await supabase.auth.signInWithPassword({ email: loginEmail, password });
        if (error) throw error;
      } else {
        const { data, error } = await supabase.auth.signUp({
          email: loginEmail,
          password,
          options: { emailRedirectTo: window.location.href },
        });
        if (error) throw error;
        if (!data.session) toast.success("Confirme o email e volte a abrir este link.");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível continuar.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface px-4 py-10">
      <div className="w-full max-w-md">
        <Link to="/" className="mb-6 inline-flex">
          <Brand />
        </Link>
        <div className="surface-card p-6">
          <h1 className="font-display text-xl font-extrabold text-foreground">Aceitar convite</h1>
          {!token ? (
            <p className="mt-2 text-sm text-muted-foreground">Este link de convite está incompleto.</p>
          ) : !ready ? (
            <Loader2 className="mt-4 h-5 w-5 animate-spin text-muted-foreground" />
          ) : email ? (
            <>
              <p className="mt-2 text-sm text-muted-foreground">
                Vai entrar na equipa com <strong className="text-foreground">{email}</strong>. O
                convite tem de ter sido feito para este email.
              </p>
              <div className="mt-5 flex gap-2">
                <Button onClick={onAccept} disabled={busy}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Aceitar convite
                </Button>
                <Button variant="outline" onClick={() => supabase.auth.signOut()}>
                  Usar outra conta
                </Button>
              </div>
            </>
          ) : (
            <form onSubmit={onLogin} className="mt-4 space-y-3">
              <p className="text-sm text-muted-foreground">
                {mode === "entrar" ? "Entre com o email convidado." : "Crie conta com o email convidado."}
              </p>
              <div className="space-y-1.5">
                <Label htmlFor="inv-email">Email</Label>
                <Input id="inv-email" type="email" required value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inv-pass">Palavra-passe</Label>
                <Input id="inv-pass" type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
              <Button type="submit" disabled={busy} className="w-full">
                {mode === "entrar" ? "Entrar" : "Criar conta"}
              </Button>
              <button type="button" className="text-sm text-primary underline" onClick={() => setMode(mode === "entrar" ? "criar" : "entrar")}>
                {mode === "entrar" ? "Ainda não tenho conta" : "Já tenho conta"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
