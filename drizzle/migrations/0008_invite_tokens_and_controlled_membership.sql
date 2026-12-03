ALTER TABLE public.establishment_invites
  ADD COLUMN IF NOT EXISTS token_hash text,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS establishment_invites_token_hash_uq
  ON public.establishment_invites (token_hash) WHERE token_hash IS NOT NULL;

COMMENT ON COLUMN public.establishment_invites.token_hash IS 'SHA-256 (hex) do código do convite; o código em claro nunca é guardado.';

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Só cria o perfil. A ligação a um estabelecimento acontece apenas em op_accept_invite
  -- ou op_create_establishment, com prova de posse do email.
  INSERT INTO public.profiles (id, full_name, phone)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', ''),
    NEW.raw_user_meta_data ->> 'phone'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$function$;

-- Guarda do perfil: passa a SECURITY INVOKER para que current_user reflita quem executa a instrução.
-- Dentro das funções controladas (dono postgres) current_user = 'postgres'; num pedido da API é anon/authenticated/service_role.
CREATE OR REPLACE FUNCTION public.guard_profile_establishment_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $function$
DECLARE
  requester uuid := auth.uid();
BEGIN
  IF current_user = 'postgres' THEN
    RETURN NEW;
  END IF;

  -- Passagem temporária para escritas sem JWT; a fechar numa migração posterior.
  IF requester IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.id IS DISTINCT FROM requester THEN
      RAISE EXCEPTION 'Só pode criar o seu próprio perfil.';
    END IF;
    IF NEW.establishment_id IS NOT NULL THEN
      RAISE EXCEPTION 'A associação a um estabelecimento é gerida pelo servidor.';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Não é permitido alterar o identificador do perfil.';
  END IF;

  IF NEW.establishment_id IS DISTINCT FROM OLD.establishment_id THEN
    RAISE EXCEPTION 'A associação do perfil ao estabelecimento não pode ser alterada diretamente.';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.op_accept_invite(_token text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  u_email text; u_confirmed timestamptz;
  inv public.establishment_invites;
  prof_est uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sessão inválida.'; END IF;
  IF _token IS NULL OR length(_token) < 32 THEN RAISE EXCEPTION 'Convite inválido.'; END IF;

  SELECT email, email_confirmed_at INTO u_email, u_confirmed FROM auth.users WHERE id = uid;
  IF u_confirmed IS NULL THEN RAISE EXCEPTION 'Confirme primeiro o seu email.'; END IF;

  SELECT * INTO inv FROM public.establishment_invites
  WHERE token_hash = encode(extensions.digest(_token, 'sha256'), 'hex')
  FOR UPDATE;
  IF inv.id IS NULL THEN RAISE EXCEPTION 'Convite inválido.'; END IF;
  IF inv.status <> 'pendente' THEN RAISE EXCEPTION 'Este convite já não está disponível.'; END IF;
  IF inv.expires_at IS NULL OR inv.expires_at <= now() THEN RAISE EXCEPTION 'Este convite expirou.'; END IF;
  IF lower(inv.email) <> lower(coalesce(u_email, '')) THEN
    RAISE EXCEPTION 'Este convite é para outro email.';
  END IF;

  SELECT establishment_id INTO prof_est FROM public.profiles WHERE id = uid FOR UPDATE;
  IF prof_est IS NOT NULL THEN RAISE EXCEPTION 'A sua conta já pertence a um estabelecimento.'; END IF;

  UPDATE public.profiles SET establishment_id = inv.establishment_id WHERE id = uid;
  INSERT INTO public.user_roles (user_id, establishment_id, role)
  VALUES (uid, inv.establishment_id, inv.role);
  UPDATE public.establishment_invites
  SET status = 'aceite', accepted_user_id = uid, accepted_at = now()
  WHERE id = inv.id;

  RETURN inv.establishment_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.op_create_establishment(
  _name text, _phone text, _city text, _address text, _currency text, _owner_name text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  prof_est uuid; eid uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sessão inválida.'; END IF;
  IF length(btrim(coalesce(_name, ''))) < 2 THEN RAISE EXCEPTION 'Indique o nome do estabelecimento.'; END IF;

  SELECT establishment_id INTO prof_est FROM public.profiles WHERE id = uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Perfil não encontrado.'; END IF;
  IF prof_est IS NOT NULL THEN RETURN prof_est; END IF;

  INSERT INTO public.establishments (name, phone, city, address, currency, created_by)
  VALUES (btrim(_name), nullif(btrim(coalesce(_phone, '')), ''), nullif(btrim(coalesce(_city, '')), ''),
          nullif(btrim(coalesce(_address, '')), ''), coalesce(nullif(btrim(coalesce(_currency, '')), ''), 'AOA'), uid)
  RETURNING id INTO eid;

  INSERT INTO public.user_roles (user_id, establishment_id, role) VALUES (uid, eid, 'proprietario');

  UPDATE public.profiles
  SET establishment_id = eid,
      full_name = coalesce(nullif(btrim(coalesce(_owner_name, '')), ''), full_name)
  WHERE id = uid;

  INSERT INTO public.audit_logs (establishment_id, actor_id, action, entity, entity_id, metadata)
  VALUES (eid, uid, 'establishment.created', 'establishments', eid::text,
          jsonb_build_object('name', btrim(_name), 'city', _city));
  RETURN eid;
END;
$function$;

CREATE OR REPLACE FUNCTION public.op_remove_member(_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE est uuid;
BEGIN
  est := public.op_manager_establishment();
  IF _user_id = auth.uid() THEN RAISE EXCEPTION 'Não pode remover a sua própria conta.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND establishment_id = est) THEN
    RAISE EXCEPTION 'Membro não encontrado nesta equipa.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND establishment_id = est
             AND role = 'proprietario') THEN
    RAISE EXCEPTION 'O Proprietário não pode ser removido.';
  END IF;

  DELETE FROM public.user_roles WHERE user_id = _user_id AND establishment_id = est;
  UPDATE public.profiles SET establishment_id = NULL WHERE id = _user_id AND establishment_id = est;

  INSERT INTO public.audit_logs (establishment_id, actor_id, action, entity, entity_id, metadata)
  VALUES (est, auth.uid(), 'equipa.membro_removido', 'profiles', _user_id::text, '{}'::jsonb);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.op_accept_invite(text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.op_create_establishment(text, text, text, text, text, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.op_remove_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.op_accept_invite(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.op_create_establishment(text, text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.op_remove_member(uuid) TO authenticated;