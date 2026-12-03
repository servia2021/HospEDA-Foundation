<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Owner-role protection and cross-tenant role checks live in the `guard_user_role_change` trigger on `user_roles`; why: RLS alone let managers edit/remove the Proprietário.
- Profile tenant assignment is guarded by a database trigger; why: profile RLS alone permits self-service tenant reassignment.
- Only `op_accept_invite`, `op_create_establishment`, `op_remove_member` (and `handle_new_user`, which only inserts a profile with no establishment) may write `profiles.establishment_id`; why: the profile guard trusts `current_user = 'postgres'`, so any other postgres-owned SECURITY DEFINER function could bypass tenant isolation.
- Never use `supabaseAdmin` to write `profiles.establishment_id` or `user_roles`; go through the controlled RPCs; why: service-role writes skip RLS and caller checks.
- Invite acceptance requires a single-use hashed token, an expiry and a session whose email matches the invite; why: account creation alone does not prove email ownership.
- Invite links are built server-side from the allowlist in `src/lib/app-origin.ts`; why: browser-supplied redirect URLs enable phishing redirects.
- AI Gateway calls live in `*.server.ts` helpers called from manager-checked server functions, and invite risk prompts receive only role, email domain and dates; why: full email addresses must not leave the app and prompts must stay server-side.
- `inviteTeamMember` rejects input without `riskConfirmed: true`, set only by the risk review dialog; why: an invitation must not be created before a manager confirms its risk summary.
