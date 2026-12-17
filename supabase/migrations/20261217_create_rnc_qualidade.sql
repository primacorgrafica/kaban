-- Módulo de Gestão e Controle de Não Conformidades (RNC) - Menu Qualidade

CREATE TABLE IF NOT EXISTS public.rnc_sequencia (
  ano INTEGER PRIMARY KEY,
  ultimo_numero INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.rnc_ocorrencias (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  numero TEXT NOT NULL UNIQUE,
  ano INTEGER NOT NULL,
  sequencial INTEGER NOT NULL,
  etapa TEXT NOT NULL DEFAULT 'entrada' CHECK (etapa IN ('entrada', 'analise', 'resolucao', 'fechamento', 'saida')),
  os_numero TEXT,
  cliente TEXT NOT NULL,
  servico TEXT NOT NULL,
  quantidade NUMERIC,
  vendedor TEXT NOT NULL,
  reclamante TEXT NOT NULL,
  descricao_falha TEXT NOT NULL,
  causa TEXT,
  acao_corretiva TEXT,
  evidencias JSONB NOT NULL DEFAULT '[]'::jsonb,
  criado_por UUID REFERENCES auth.users(id),
  criado_por_nome TEXT,
  encerrado_por UUID REFERENCES auth.users(id),
  encerrado_por_nome TEXT,
  encerrado_em TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (ano, sequencial)
);

CREATE TABLE IF NOT EXISTS public.rnc_historico (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rnc_id UUID NOT NULL REFERENCES public.rnc_ocorrencias(id) ON DELETE CASCADE,
  etapa_anterior TEXT,
  etapa_nova TEXT,
  acao TEXT NOT NULL,
  detalhes TEXT,
  usuario_id UUID,
  usuario_nome TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rnc_ocorrencias_etapa ON public.rnc_ocorrencias(etapa);
CREATE INDEX IF NOT EXISTS idx_rnc_ocorrencias_created_at ON public.rnc_ocorrencias(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rnc_historico_rnc_id ON public.rnc_historico(rnc_id, created_at DESC);

ALTER TABLE public.rnc_sequencia ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rnc_ocorrencias ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rnc_historico ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'rnc_ocorrencias' AND policyname = 'rnc_ocorrencias_all_auth') THEN
    CREATE POLICY rnc_ocorrencias_all_auth ON public.rnc_ocorrencias FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'rnc_historico' AND policyname = 'rnc_historico_all_auth') THEN
    CREATE POLICY rnc_historico_all_auth ON public.rnc_historico FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'rnc_sequencia' AND policyname = 'rnc_sequencia_all_auth') THEN
    CREATE POLICY rnc_sequencia_all_auth ON public.rnc_sequencia FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Função atômica para criar RNC com numeração sequencial XXX/ANO por ano
CREATE OR REPLACE FUNCTION public.create_rnc_ocorrencia(
  p_os_numero TEXT,
  p_cliente TEXT,
  p_servico TEXT,
  p_quantidade NUMERIC,
  p_vendedor TEXT,
  p_reclamante TEXT,
  p_descricao_falha TEXT,
  p_evidencias JSONB DEFAULT '[]'::jsonb,
  p_criado_por UUID DEFAULT NULL,
  p_criado_por_nome TEXT DEFAULT NULL
)
RETURNS public.rnc_ocorrencias
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_ano INTEGER := EXTRACT(YEAR FROM now())::INTEGER;
  v_seq INTEGER;
  v_numero TEXT;
  v_row public.rnc_ocorrencias;
BEGIN
  INSERT INTO public.rnc_sequencia (ano, ultimo_numero)
  VALUES (v_ano, 1)
  ON CONFLICT (ano) DO UPDATE
    SET ultimo_numero = public.rnc_sequencia.ultimo_numero + 1
  RETURNING ultimo_numero INTO v_seq;

  v_numero := lpad(v_seq::TEXT, 3, '0') || '/' || v_ano::TEXT;

  INSERT INTO public.rnc_ocorrencias (
    numero, ano, sequencial, etapa,
    os_numero, cliente, servico, quantidade,
    vendedor, reclamante, descricao_falha, evidencias,
    criado_por, criado_por_nome
  ) VALUES (
    v_numero, v_ano, v_seq, 'entrada',
    NULLIF(trim(COALESCE(p_os_numero, '')), ''),
    trim(p_cliente),
    trim(p_servico),
    p_quantidade,
    trim(p_vendedor),
    trim(p_reclamante),
    trim(p_descricao_falha),
    COALESCE(p_evidencias, '[]'::jsonb),
    p_criado_por,
    p_criado_por_nome
  )
  RETURNING * INTO v_row;

  INSERT INTO public.rnc_historico (
    rnc_id, etapa_anterior, etapa_nova, acao, detalhes, usuario_id, usuario_nome
  ) VALUES (
    v_row.id, NULL, 'entrada', 'abertura',
    'Ocorrência ' || v_numero || ' aberta manualmente.',
    p_criado_por, p_criado_por_nome
  );

  RETURN v_row;
END;
$$;

-- Bucket de evidências (fotos e vídeos)
INSERT INTO storage.buckets (id, name, public)
VALUES ('rnc-evidencias', 'rnc-evidencias', true)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'rnc_evidencias_auth_all') THEN
    CREATE POLICY rnc_evidencias_auth_all ON storage.objects
      FOR ALL TO authenticated
      USING (bucket_id = 'rnc-evidencias')
      WITH CHECK (bucket_id = 'rnc-evidencias');
  END IF;
END $$;
