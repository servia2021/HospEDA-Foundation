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
