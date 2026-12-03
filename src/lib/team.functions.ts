import { createServerFn } from "@tanstack/react-start";
import { getRequest, getRequestHeader } from "@tanstack/react-start/server";
import { buildInviteLink, resolveAppOrigin } from "@/lib/app-origin";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isAppRole, type AppRole } from "@/lib/roles";
import type { InviteRiskResult } from "@/lib/invite-risk.server";

export type TeamMember = {
  userId: string;
  fullName: string | null;
  email: string | null;
  role: AppRole | null;
  isSelf: boolean;
};

export type TeamInvite = {
  id: string;
  email: string;
  role: AppRole;
  createdAt: string;
};

export type TeamOverview = {
  members: TeamMember[];
  invites: TeamInvite[];
};

const assignableRole = z.enum(["administrador", "recepcionista"]);

/** Garante que o utilizador atual é Proprietário/Administrador do seu estabelecimento. */
async function requireManager(context: {
  supabase: import("@supabase/supabase-js").SupabaseClient<
    import("@/integrations/supabase/types").Database
  >;
  userId: string;
}) {
  const { supabase, userId } = context;

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("establishment_id")
    .eq("id", userId)
    .maybeSingle();
  if (profileError) throw new Error(profileError.message);
  if (!profile?.establishment_id) throw new Error("Nenhum estabelecimento associado.");

  const { data: isManager, error: roleError } = await supabase.rpc("is_manager", {
    _user_id: userId,
    _establishment_id: profile.establishment_id,
  });
  if (roleError) throw new Error(roleError.message);
  if (!isManager) throw new Error("Não tem permissão para gerir a equipa.");

  return { establishmentId: profile.establishment_id as string };
}

/** Emails dos membros (auth.users só é acessível com privilégios de serviço). */
async function emailsByUserId(userIds: string[]): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>();
  if (userIds.length === 0) return map;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await Promise.all(
    userIds.map(async (id) => {
      const { data } = await supabaseAdmin.auth.admin.getUserById(id);
      map.set(id, data?.user?.email ?? null);
    }),
  );
  return map;
}

/** Lista membros e convites pendentes do estabelecimento ativo. */
export const getTeamOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<TeamOverview> => {
    const { supabase, userId } = context;
    const { establishmentId } = await requireManager({ supabase, userId });

    const { data: profiles, error: profilesError } = await supabase
      .from("profiles")
      .select("id, full_name")
      .eq("establishment_id", establishmentId);
    if (profilesError) throw new Error(profilesError.message);

    const { data: roleRows, error: rolesError } = await supabase
      .from("user_roles")
      .select("user_id, role")
      .eq("establishment_id", establishmentId);
    if (rolesError) throw new Error(rolesError.message);

    const roleByUser = new Map<string, AppRole>();
    for (const row of roleRows ?? []) {
      const value = row.role as string;
      if (isAppRole(value)) roleByUser.set(row.user_id, value);
    }

    const ids = (profiles ?? []).map((p) => p.id);
    const emails = await emailsByUserId(ids);

    const members: TeamMember[] = (profiles ?? [])
      .map((p) => ({
        userId: p.id,
        fullName: p.full_name,
        email: emails.get(p.id) ?? null,
        role: roleByUser.get(p.id) ?? null,
        isSelf: p.id === userId,
      }))
      .sort((a, b) => {
        const order: Record<string, number> = {
          proprietario: 0,
          administrador: 1,
          recepcionista: 2,
        };
        return (order[a.role ?? "recepcionista"] ?? 3) - (order[b.role ?? "recepcionista"] ?? 3);
      });

    const { data: inviteRows, error: invitesError } = await supabase
      .from("establishment_invites")
      .select("id, email, role, created_at")
      .eq("establishment_id", establishmentId)
      .eq("status", "pendente")
      .order("created_at", { ascending: false });
    if (invitesError) throw new Error(invitesError.message);

    const invites: TeamInvite[] = (inviteRows ?? []).map((row) => ({
      id: row.id,
      email: row.email,
      role: row.role as AppRole,
      createdAt: row.created_at,
    }));

    return { members, invites };
  });

const inviteDraftSchema = z.object({
  email: z.string().trim().toLowerCase().email("Indique um email válido").max(160),
  role: assignableRole,
});

// O convite só é criado depois de o gestor confirmar o resumo de risco.
const inviteSchema = inviteDraftSchema.extend({
  riskConfirmed: z.literal(true, { message: "Confirme primeiro o resumo de risco." }),
});

export type InviteResult = {
  outcome: "convite_enviado" | "convite_criado";
  email: string;
  /** Link de aceitação (só para partilha pelo gestor; a aceitação exige email confirmado). */
  link: string;
  expiresAt: string;
};

const INVITE_TTL_DAYS = 7;

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export type InviteRiskPreview = { summary: string | null; error: string | null };

/** Resumo de risco de um convite ainda por criar, para o gestor confirmar. Não grava nada. */
export const previewInviteRisk = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => inviteDraftSchema.parse(data))
  .handler(async ({ context, data }): Promise<InviteRiskPreview> => {
    const { supabase, userId } = context;
    await requireManager({ supabase, userId });

    const now = new Date();
    const { summarizeInviteRisks } = await import("@/lib/invite-risk.server");
    const result = await summarizeInviteRisks(
      [
        {
          id: "novo",
          email: data.email,
          role: data.role,
          createdAt: now.toISOString(),
          expiresAt: new Date(now.getTime() + INVITE_TTL_DAYS * 86_400_000).toISOString(),
        },
      ],
      now,
    );
    const summary = result.risks[0]?.summary ?? null;
    return {
      summary,
      error: summary ? null : (result.error ?? "Não foi possível gerar o resumo de risco."),
    };
  });

/**
 * Cria um convite com código de uso único e prazo.
 * O establishment_id vem do perfil de quem convida; nenhuma conta é ligada aqui.
 * A ligação só acontece em op_accept_invite, com sessão de email confirmado.
 */
export const inviteTeamMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => inviteSchema.parse(data))
  .handler(async ({ context, data }): Promise<InviteResult> => {
    const { supabase, userId } = context;
    const { establishmentId } = await requireManager({ supabase, userId });

    const token = randomToken();
    const tokenHash = await sha256Hex(token);
    const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000).toISOString();

    const { error: inviteError } = await supabase.from("establishment_invites").insert({
      establishment_id: establishmentId,
      email: data.email,
      role: data.role,
      invited_by: userId,
      status: "pendente",
      token_hash: tokenHash,
      expires_at: expiresAt,
    });
    if (inviteError) {
      if (inviteError.code === "23505" || inviteError.code === "23P01") {
        throw new Error("Já existe um convite pendente para este email.");
      }
      throw new Error(inviteError.message);
    }

    const request = getRequest();
    const requestOrigin = getRequestHeader("origin") ?? (request ? new URL(request.url).origin : null);
    const link = buildInviteLink(resolveAppOrigin(requestOrigin), token);

    // Email de convite da autenticação (só funciona para quem ainda não tem conta).
    // O redirectTo é o link construído no servidor a partir da lista de origens permitidas.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error: mailError } = await supabaseAdmin.auth.admin.inviteUserByEmail(data.email, {
      redirectTo: link,
    });

    return {
      outcome: mailError ? "convite_criado" : "convite_enviado",
      email: data.email,
      link,
      expiresAt,
    };
  });

const acceptSchema = z.object({ token: z.string().trim().regex(/^[a-f0-9]{64}$/, "Convite inválido.") });

/** Aceita um convite com a sessão atual (email confirmado e igual ao do convite). */
export const acceptTeamInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => acceptSchema.parse(data))
  .handler(async ({ context, data }) => {
    const { error } = await context.supabase.rpc("op_accept_invite", { _token: data.token });
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/**
 * Resumo de risco de cada convite pendente, só para Proprietário/Administrador.
 * Os convites são lidos aqui no servidor; o navegador não envia nenhum dado.
 */
export const getInviteRiskSummaries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<InviteRiskResult> => {
    const { supabase, userId } = context;
    const { establishmentId } = await requireManager({ supabase, userId });

    const { data: rows, error } = await supabase
      .from("establishment_invites")
      .select("id, email, role, created_at, expires_at")
      .eq("establishment_id", establishmentId)
      .eq("status", "pendente")
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);

    const { summarizeInviteRisks } = await import("@/lib/invite-risk.server");
    return summarizeInviteRisks(
      (rows ?? []).map((row) => ({
        id: row.id,
        email: row.email,
        role: row.role as string,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
      })),
    );
  });

const changeRoleSchema = z.object({
  userId: z.string().uuid(),
  role: assignableRole,
});

/** Altera o papel de um membro entre Administrador e Recepcionista. */
export const updateTeamMemberRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => changeRoleSchema.parse(data))
  .handler(async ({ context, data }) => {
    const { supabase, userId } = context;
    const { establishmentId } = await requireManager({ supabase, userId });
    if (data.userId === userId) throw new Error("Não pode alterar o seu próprio papel.");


    const { data: rows, error } = await supabase
      .from("user_roles")
      .select("id, role")
      .eq("establishment_id", establishmentId)
      .eq("user_id", data.userId);
    if (error) throw new Error(error.message);
    if (!rows || rows.length === 0) throw new Error("Membro não encontrado nesta equipa.");
    if (rows.some((row) => row.role === "proprietario")) {
      throw new Error("O papel do Proprietário não pode ser alterado aqui.");
    }

    const { error: updateError } = await supabase
      .from("user_roles")
      .update({ role: data.role })
      .eq("id", rows[0]!.id);
    if (updateError) throw new Error(updateError.message);

    return { ok: true as const };
  });

const removeSchema = z.object({ userId: z.string().uuid() });

/** Remove o acesso de um membro (nunca o Proprietário nem a própria conta), via op_remove_member. */
export const removeTeamMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => removeSchema.parse(data))
  .handler(async ({ context, data }) => {
    const { supabase, userId } = context;
    if (data.userId === userId) throw new Error("Não pode remover o seu próprio acesso.");
    const { error } = await supabase.rpc("op_remove_member", { _user_id: data.userId });
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

const cancelInviteSchema = z.object({ inviteId: z.string().uuid() });

/** Cancela um convite pendente. */
export const cancelTeamInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => cancelInviteSchema.parse(data))
  .handler(async ({ context, data }) => {
    const { supabase, userId } = context;
    const { establishmentId } = await requireManager({ supabase, userId });

    const { data: updated, error } = await supabase
      .from("establishment_invites")
      .update({ status: "cancelado" })
      .eq("id", data.inviteId)
      .eq("establishment_id", establishmentId)
      .eq("status", "pendente")
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!updated) throw new Error("Convite não encontrado.");

    return { ok: true as const };
  });
