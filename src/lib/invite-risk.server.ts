import { GatewayError, streamResponse } from "@lovable.dev/ai-gateway";
import { z } from "zod";

export type InviteRiskInput = {
  id: string;
  email: string;
  role: string;
  createdAt: string;
  expiresAt: string | null;
};

export type InviteRisk = { inviteId: string; summary: string };
export type InviteRiskResult = { risks: InviteRisk[]; error: string | null };

const FREE_MAIL_DOMAINS = new Set([
  "gmail.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "yahoo.com",
  "icloud.com",
  "sapo.pt",
  "sapo.ao",
]);

const DAY_MS = 86_400_000;

/**
 * Factos enviados ao modelo. O endereço completo nunca sai da app:
 * só o domínio, o papel e as datas do convite.
 */
export function inviteRiskFacts(invite: InviteRiskInput, n: number, now: Date) {
  const domain = invite.email.split("@")[1]?.toLowerCase() ?? "";
  const created = new Date(invite.createdAt).getTime();
  const expires = invite.expiresAt ? new Date(invite.expiresAt).getTime() : null;
  return {
    n,
    papel: invite.role,
    dominio_email: domain,
    email_pessoal_gratuito: FREE_MAIL_DOMAINS.has(domain),
    dias_desde_convite: Math.max(0, Math.floor((now.getTime() - created) / DAY_MS)),
    dias_ate_expirar: expires === null ? null : Math.ceil((expires - now.getTime()) / DAY_MS),
  };
}

const outputSchema = z.object({
  resumos: z.array(z.object({ n: z.number().int(), resumo: z.string().trim().min(1).max(400) })),
});

const INSTRUCTIONS = [
  "És um assistente de segurança do HOSPEDA, uma aplicação de gestão de hospedarias em Angola.",
  "Recebes convites pendentes para a equipa de um estabelecimento, em JSON.",
  "Para cada convite escreve um resumo de risco em português de Portugal, numa só frase, com no máximo 25 palavras, para o Proprietário ler antes de confirmar.",
  "Baseia-te apenas nos factos dados: papel (administrador gere equipa, preços e anulações; recepcionista regista entradas, saídas e pagamentos), tipo de domínio do email, idade do convite e dias até expirar (null significa convite antigo sem link válido).",
  "Não inventes factos sobre a pessoa, não dês conselhos genéricos e devolve exatamente um resumo por convite, com o mesmo n.",
].join(" ");

/** Gera um resumo de risco por convite pendente através do Lovable AI Gateway. */
export async function summarizeInviteRisks(
  invites: InviteRiskInput[],
  now: Date = new Date(),
): Promise<InviteRiskResult> {
  if (invites.length === 0) return { risks: [], error: null };
  const facts = invites.map((invite, index) => inviteRiskFacts(invite, index + 1, now));

  try {
    const stream = await streamResponse({
      model: "openai/gpt-6-astra",
      instructions: INSTRUCTIONS,
      input: JSON.stringify({ convites: facts }),
      reasoning: { effort: "low" },
      text: {
        format: {
          type: "json_schema",
          name: "resumos_de_risco",
          strict: true,
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["resumos"],
            properties: {
              resumos: {
                type: "array",
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["n", "resumo"],
                  properties: { n: { type: "integer" }, resumo: { type: "string" } },
                },
              },
            },
          },
        },
      },
    });

    let text = "";
    for await (const event of stream) {
      if (event.type === "response.output_text.delta") text += event.delta;
    }

    const parsed = outputSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      console.error("[invite-risk] resposta inesperada do modelo");
      return { risks: [], error: "Não foi possível gerar os resumos de risco. Tente novamente." };
    }

    const risks: InviteRisk[] = [];
    for (const item of parsed.data.resumos) {
      const invite = invites[item.n - 1];
      if (invite) risks.push({ inviteId: invite.id, summary: item.resumo });
    }
    return { risks, error: null };
  } catch (error) {
    if (error instanceof GatewayError) {
      console.error("[invite-risk]", JSON.stringify(error.toJSON()));
      return {
        risks: [],
        error:
          error.code === "payment_required"
            ? "Sem créditos de IA para gerar os resumos de risco."
            : "Não foi possível gerar os resumos de risco agora.",
      };
    }
    console.error("[invite-risk]", error);
    return { risks: [], error: "Não foi possível gerar os resumos de risco. Tente novamente." };
  }
}
