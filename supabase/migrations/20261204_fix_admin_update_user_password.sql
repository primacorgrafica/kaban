-- Corrige search_path da RPC admin_update_user_profile para incluir o schema 'extensions'
-- (onde o pgcrypto / gen_salt / crypt fica instalado no Supabase), evitando falha silenciosa ao alterar senhas.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION public.admin_update_user_profile(
  p_user_id UUID,
  p_nome TEXT,
  p_email TEXT DEFAULT NULL,
  p_modulos_acesso TEXT[] DEFAULT NULL,
  p_password TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_caller_is_admin BOOLEAN;
  v_clean_email TEXT;
BEGIN
  v_caller_is_admin := (
    public.get_user_role(auth.uid()) = 'admin'
    OR public.has_role(auth.uid(), 'admin'::app_role)
  );

  IF NOT (v_caller_is_admin OR auth.uid() = p_user_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Apenas administradores podem atualizar usuários.');
  END IF;

  v_clean_email := NULLIF(LOWER(TRIM(p_email)), '');

  UPDATE public.profiles
  SET
    nome = COALESCE(NULLIF(trim(p_nome), ''), nome),
    email = COALESCE(v_clean_email, email),
    modulos_acesso = COALESCE(p_modulos_acesso, modulos_acesso)
  WHERE user_id = p_user_id;

  IF v_clean_email IS NOT NULL THEN
    UPDATE auth.users
    SET
      email = v_clean_email,
      raw_user_meta_data = jsonb_set(COALESCE(raw_user_meta_data, '{}'::jsonb), '{nome}', to_jsonb(trim(p_nome))),
      updated_at = now()
    WHERE id = p_user_id;

    UPDATE auth.identities
    SET
      identity_data = jsonb_set(COALESCE(identity_data, '{}'::jsonb), '{email}', to_jsonb(v_clean_email)),
      updated_at = now()
    WHERE user_id = p_user_id AND provider = 'email';
  END IF;

  IF p_password IS NOT NULL AND length(trim(p_password)) >= 6 THEN
    UPDATE auth.users
    SET
      encrypted_password = extensions.crypt(trim(p_password), extensions.gen_salt('bf')),
      email_confirmed_at = COALESCE(email_confirmed_at, now()),
      updated_at = now()
    WHERE id = p_user_id;
  END IF;

  IF v_clean_email IS NOT NULL THEN
    UPDATE public.vendedores
    SET
      nome = COALESCE(NULLIF(trim(p_nome), ''), nome),
      email = v_clean_email,
      user_id = p_user_id
    WHERE user_id = p_user_id OR lower(trim(nome)) = lower(trim(p_nome));
  END IF;

  RETURN jsonb_build_object('success', true);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_update_user_profile(UUID, TEXT, TEXT, TEXT[], TEXT) TO authenticated;
