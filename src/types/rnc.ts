export type RncEtapa = "entrada" | "analise" | "resolucao" | "fechamento" | "saida";
export type RncTipoNf = "interna" | "externa";

export const RNC_ETAPAS: { id: RncEtapa; label: string; description: string; color: string }[] = [
  { id: "entrada", label: "Entrada", description: "Registro manual da não conformidade", color: "border-blue-500/40 bg-blue-500/10 text-blue-400" },
  { id: "analise", label: "Análise", description: "Investigação e registro da causa", color: "border-amber-500/40 bg-amber-500/10 text-amber-400" },
  { id: "resolucao", label: "Resolução", description: "Definição e execução da ação corretiva", color: "border-violet-500/40 bg-violet-500/10 text-violet-400" },
  { id: "fechamento", label: "Fechamento", description: "Conferência e validação antes da saída", color: "border-cyan-500/40 bg-cyan-500/10 text-cyan-400" },
  { id: "saida", label: "Saída", description: "Ocorrência encerrada", color: "border-emerald-500/40 bg-emerald-500/10 text-emerald-400" },
];

export interface RncEvidencia {
  id: string;
  name: string;
  url: string;
  path: string;
  type: string;
  size: number;
  uploaded_at: string;
  uploaded_by: string;
}

export interface RncOcorrencia {
  id: string;
  numero: string;
  ano: number;
  sequencial: number;
  etapa: RncEtapa;
  os_numero: string | null;
  cliente: string;
  servico: string;
  quantidade: number | null;
  vendedor: string;
  reclamante: string;
  descricao_falha: string;
  causa: string | null;
  acao_corretiva: string | null;
  evidencias: RncEvidencia[];
  criado_por: string | null;
  criado_por_nome: string | null;
  encerrado_por: string | null;
  encerrado_por_nome: string | null;
  encerrado_em: string | null;
  arquivado?: boolean;
  tipo_nf?: RncTipoNf | null;
  procedente?: boolean | null;
  created_at: string;
  updated_at: string;
}

export interface RncHistoricoItem {
  id: string;
  rnc_id: string;
  etapa_anterior: string | null;
  etapa_nova: string | null;
  acao: string;
  detalhes: string | null;
  usuario_id: string | null;
  usuario_nome: string | null;
  created_at: string;
}
