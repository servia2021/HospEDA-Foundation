/**
 * Origens da própria app autorizadas para links de convite.
 * O link é sempre construído no servidor; nunca se aceita um URL vindo do navegador.
 */
const PROJECT_ID = "87e9b8b2-6d7c-4a51-8eea-ba74c17fa1d2";
export const DEFAULT_APP_ORIGIN = `https://id-preview--${PROJECT_ID}.lovable.app`;

const ALLOWED_ORIGIN_PATTERNS: RegExp[] = [
  /^http:\/\/localhost:8080$/,
  new RegExp(`^https://id-preview(-[a-z0-9]+)?--${PROJECT_ID}\\.lovable\\.app$`),
  new RegExp(`^https://project--${PROJECT_ID}(-dev)?\\.lovable\\.app$`),
  new RegExp(`^https://${PROJECT_ID}(-thr_[a-z0-9]+)?\\.lovableproject\\.com$`),
];

export function isAllowedAppOrigin(origin: string | null | undefined): origin is string {
  if (!origin) return false;
  return ALLOWED_ORIGIN_PATTERNS.some((re) => re.test(origin));
}

/** Devolve a origem pedida se estiver na lista; caso contrário a origem predefinida. */
export function resolveAppOrigin(candidate: string | null | undefined): string {
  return isAllowedAppOrigin(candidate) ? candidate : DEFAULT_APP_ORIGIN;
}

export function buildInviteLink(origin: string, token: string): string {
  return `${resolveAppOrigin(origin)}/convite?token=${encodeURIComponent(token)}`;
}
