CREATE OR REPLACE FUNCTION public.guard_profile_establishment_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  requester uuid := auth.uid();
BEGIN
  -- Auth lifecycle triggers and trusted server-side operations run without an end-user JWT.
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
    IF OLD.id IS DISTINCT FROM requester
       OR OLD.establishment_id IS NOT NULL
       OR NEW.establishment_id IS NULL
       OR NOT EXISTS (
         SELECT 1
         FROM public.establishments e
         JOIN public.user_roles ur
           ON ur.establishment_id = e.id
          AND ur.user_id = requester
          AND ur.role = 'proprietario'::public.app_role
         WHERE e.id = NEW.establishment_id
           AND e.created_by = requester
       ) THEN
      RAISE EXCEPTION 'A associação do perfil ao estabelecimento não pode ser alterada diretamente.';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_profiles_guard_establishment_change
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_establishment_change();

REVOKE EXECUTE ON FUNCTION public.guard_profile_establishment_change() FROM PUBLIC, anon, authenticated;