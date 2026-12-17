ALTER TABLE public.rnc_ocorrencias
ADD COLUMN IF NOT EXISTS tipo_nf text CHECK (tipo_nf IN ('interna', 'externa'));
