import { useState } from "react";
import { addWeeks, subWeeks, addMonths, subMonths, format } from "date-fns";
import { ptBR } from "date-fns/locale";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  RefreshCw,
  Clock,
  Users,
  RotateCcw,
  ArrowDownToLine,
  ArrowUpFromLine,
  Layers,
  GitCompare,
  Printer,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { usePreimpressaoReport, ReportPeriodType } from "@/hooks/usePreimpressaoReport";
import { formatDurationMs } from "@/lib/businessHours";

export function PreimpressaoReportTab() {
  const [periodType, setPeriodType] = useState<ReportPeriodType>("weekly");
  const [referenceDate, setReferenceDate] = useState<Date>(() => new Date());

  const { data, loading, error, reload } = usePreimpressaoReport(periodType, referenceDate, true);

  const handlePrev = () => {
    setReferenceDate((d) => (periodType === "weekly" ? subWeeks(d, 1) : subMonths(d, 1)));
  };

  const handleNext = () => {
    setReferenceDate((d) => (periodType === "weekly" ? addWeeks(d, 1) : addMonths(d, 1)));
  };

  const periodLabel = data
    ? periodType === "weekly"
      ? `${format(data.periodStart, "dd/MM/yyyy", { locale: ptBR })} – ${format(data.periodEnd, "dd/MM/yyyy", { locale: ptBR })}`
      : format(data.periodStart, "MMMM 'de' yyyy", { locale: ptBR })
    : "Carregando...";

  const handleExportCsv = () => {
    if (!data) return;
    const rows: string[][] = [
      ["Relatório Pré-Impressão", periodType === "weekly" ? "Semanal" : "Mensal", periodLabel],
      [],
      ["Indicador", "Valor"],
      ["O.S. que entraram", String(data.osEntraram)],
      ["O.S. que saíram", String(data.osSairam)],
      ["Total entradas em preparação", String(data.totalEntradasPreparacao)],
      ["Diferença (Preparação - Entrada)", String(data.diferencaPreparacaoEntrada)],
      ["Provas produzidas", String(data.provasProduzidas)],
      ["O.S. com revisões", String(data.revisoes.length)],
      ["Total de revisões", String(data.totalRevisoesGeral)],
      [],
      ["Tempos (Horário Comercial)", "Mínimo", "Média", "Máximo", "Amostras"],
      [
        "Entrada -> Ag. Aprovação",
        formatDurationMs(data.tempoEntradaAgAprovacao.min),
        formatDurationMs(data.tempoEntradaAgAprovacao.avg),
        formatDurationMs(data.tempoEntradaAgAprovacao.max),
        String(data.tempoEntradaAgAprovacao.count),
      ],
      [
        "Confecção de Prova",
        formatDurationMs(data.tempoConfeccaoProva.min),
        formatDurationMs(data.tempoConfeccaoProva.avg),
        formatDurationMs(data.tempoConfeccaoProva.max),
        String(data.tempoConfeccaoProva.count),
      ],
      [
        "Entrada -> Saída",
        formatDurationMs(data.tempoEntradaSaida.min),
        formatDurationMs(data.tempoEntradaSaida.avg),
        formatDurationMs(data.tempoEntradaSaida.max),
        String(data.tempoEntradaSaida.count),
      ],
      [
        "Tempo em Ag. Aprovação",
        formatDurationMs(data.tempoAgAprovacao.min),
        formatDurationMs(data.tempoAgAprovacao.avg),
        formatDurationMs(data.tempoAgAprovacao.max),
        String(data.tempoAgAprovacao.count),
      ],
      [],
      ["Operador", "O.S. Preparadas", "Tempo Mín", "Tempo Médio", "Tempo Máx"],
      ...data.operadores.map((op) => [
        op.operador,
        String(op.osPreparadas),
        formatDurationMs(op.tempoPreparo.min),
        formatDurationMs(op.tempoPreparo.avg),
        formatDurationMs(op.tempoPreparo.max),
      ]),
      [],
      ["O.S. com Revisão", "Cliente", "Total Revisões"],
      ...data.revisoes.map((r) => [r.titulo, r.cliente, String(r.totalRevisoes)]),
    ];

    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `relatorio-pre-impressao-${format(data.periodStart, "yyyy-MM-dd")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Barra de controles */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-card/60 border border-border/70 rounded-xl p-3">
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg bg-muted/60 p-0.5 border border-border/50">
            <button
              type="button"
              onClick={() => setPeriodType("weekly")}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                periodType === "weekly" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Semanal
            </button>
            <button
              type="button"
              onClick={() => setPeriodType("monthly")}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                periodType === "monthly" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Mensal
            </button>
          </div>

          <div className="flex items-center gap-1 ml-2">
            <Button variant="outline" size="icon" className="h-8 w-8" onClick={handlePrev} title="Período anterior">
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="px-3 text-xs font-semibold capitalize min-w-[170px] text-center">{periodLabel}</span>
            <Button variant="outline" size="icon" className="h-8 w-8" onClick={handleNext} title="Próximo período">
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] text-muted-foreground hidden sm:inline">
            Horário comercial: Seg–Sex, 08:00–18:00
          </span>
          <Button variant="outline" size="sm" onClick={reload} disabled={loading} className="h-8 gap-1.5 text-xs">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Atualizar
          </Button>
          <Button variant="default" size="sm" onClick={handleExportCsv} disabled={!data || loading} className="h-8 gap-1.5 text-xs">
            <Download className="h-3.5 w-3.5" />
            Exportar CSV
          </Button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs">{error}</div>
      )}

      {loading && !data ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground gap-2 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" />
          Calculando relatório de Pré-Impressão...
        </div>
      ) : data ? (
        <>
          {/* KPIs de Volumetria */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <Card className="border-border/60">
              <CardContent className="p-3.5">
                <div className="flex items-center justify-between text-muted-foreground mb-1">
                  <span className="text-[11px] font-medium">Entraram</span>
                  <ArrowDownToLine className="h-3.5 w-3.5 text-blue-500" />
                </div>
                <div className="text-2xl font-bold font-mono-tech">{data.osEntraram}</div>
                <p className="text-[10px] text-muted-foreground mt-0.5">O.S. na entrada</p>
              </CardContent>
            </Card>

            <Card className="border-border/60">
              <CardContent className="p-3.5">
                <div className="flex items-center justify-between text-muted-foreground mb-1">
                  <span className="text-[11px] font-medium">Saíram</span>
                  <ArrowUpFromLine className="h-3.5 w-3.5 text-emerald-500" />
                </div>
                <div className="text-2xl font-bold font-mono-tech">{data.osSairam}</div>
                <p className="text-[10px] text-muted-foreground mt-0.5">Arquivos liberados</p>
              </CardContent>
            </Card>

            <Card className="border-border/60">
              <CardContent className="p-3.5">
                <div className="flex items-center justify-between text-muted-foreground mb-1">
                  <span className="text-[11px] font-medium">Em Preparação</span>
                  <Layers className="h-3.5 w-3.5 text-violet-500" />
                </div>
                <div className="text-2xl font-bold font-mono-tech">{data.totalEntradasPreparacao}</div>
                <p className="text-[10px] text-muted-foreground mt-0.5">Total de entradas</p>
              </CardContent>
            </Card>

            <Card className="border-border/60">
              <CardContent className="p-3.5">
                <div className="flex items-center justify-between text-muted-foreground mb-1">
                  <span className="text-[11px] font-medium">Dif. Prep − Ent</span>
                  <GitCompare className="h-3.5 w-3.5 text-amber-500" />
                </div>
                <div className="text-2xl font-bold font-mono-tech">
                  {data.diferencaPreparacaoEntrada > 0 ? `+${data.diferencaPreparacaoEntrada}` : data.diferencaPreparacaoEntrada}
                </div>
                <p className="text-[10px] text-muted-foreground mt-0.5">Retornos / saldo</p>
              </CardContent>
            </Card>

            <Card className="border-border/60">
              <CardContent className="p-3.5">
                <div className="flex items-center justify-between text-muted-foreground mb-1">
                  <span className="text-[11px] font-medium">Provas</span>
                  <Printer className="h-3.5 w-3.5 text-cyan-500" />
                </div>
                <div className="text-2xl font-bold font-mono-tech">{data.provasProduzidas}</div>
                <p className="text-[10px] text-muted-foreground mt-0.5">Provas produzidas</p>
              </CardContent>
            </Card>

            <Card className="border-border/60">
              <CardContent className="p-3.5">
                <div className="flex items-center justify-between text-muted-foreground mb-1">
                  <span className="text-[11px] font-medium">Revisões</span>
                  <RotateCcw className="h-3.5 w-3.5 text-rose-500" />
                </div>
                <div className="text-2xl font-bold font-mono-tech">{data.revisoes.length}</div>
                <p className="text-[10px] text-muted-foreground mt-0.5">{data.totalRevisoesGeral} revisões no total</p>
              </CardContent>
            </Card>
          </div>

          {/* Tempos em Horário Comercial */}
          <Card className="border-border/60">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Clock className="h-4 w-4 text-primary" />
                Tempos de Processo (Horário Comercial)
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Etapa / Indicador</TableHead>
                    <TableHead className="text-xs text-right">Mínimo</TableHead>
                    <TableHead className="text-xs text-right">Média</TableHead>
                    <TableHead className="text-xs text-right">Máximo</TableHead>
                    <TableHead className="text-xs text-right">Amostras</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[
                    { label: "Entrada → Ag. Aprovação", stats: data.tempoEntradaAgAprovacao },
                    { label: "Confecção de Prova", stats: data.tempoConfeccaoProva },
                    { label: "Entrada → Saída", stats: data.tempoEntradaSaida },
                    { label: "Tempo em Ag. Aprovação", stats: data.tempoAgAprovacao },
                  ].map((row) => (
                    <TableRow key={row.label}>
                      <TableCell className="text-xs font-medium">{row.label}</TableCell>
                      <TableCell className="text-xs text-right font-mono-tech">{formatDurationMs(row.stats.min)}</TableCell>
                      <TableCell className="text-xs text-right font-mono-tech font-semibold text-primary">
                        {formatDurationMs(row.stats.avg)}
                      </TableCell>
                      <TableCell className="text-xs text-right font-mono-tech">{formatDurationMs(row.stats.max)}</TableCell>
                      <TableCell className="text-xs text-right font-mono-tech text-muted-foreground">{row.stats.count}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Operadores */}
            <Card className="border-border/60">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <Users className="h-4 w-4 text-primary" />
                  Operadores — Preparação
                </CardTitle>
              </CardHeader>
              <CardContent>
                {data.operadores.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 text-center">Nenhum registro de preparo no período.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-xs">Operador</TableHead>
                        <TableHead className="text-xs text-right">O.S.</TableHead>
                        <TableHead className="text-xs text-right">Mín</TableHead>
                        <TableHead className="text-xs text-right">Méd</TableHead>
                        <TableHead className="text-xs text-right">Máx</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.operadores.map((op) => (
                        <TableRow key={op.operador}>
                          <TableCell className="text-xs font-medium">{op.operador}</TableCell>
                          <TableCell className="text-xs text-right font-mono-tech font-bold">{op.osPreparadas}</TableCell>
                          <TableCell className="text-xs text-right font-mono-tech">{formatDurationMs(op.tempoPreparo.min)}</TableCell>
                          <TableCell className="text-xs text-right font-mono-tech text-primary font-semibold">
                            {formatDurationMs(op.tempoPreparo.avg)}
                          </TableCell>
                          <TableCell className="text-xs text-right font-mono-tech">{formatDurationMs(op.tempoPreparo.max)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>

            {/* O.S. com Revisões */}
            <Card className="border-border/60">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <RotateCcw className="h-4 w-4 text-rose-500" />
                  O.S. com Revisões ({data.revisoes.length})
                </CardTitle>
              </CardHeader>
              <CardContent>
                {data.revisoes.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 text-center">Nenhuma O.S. com revisão no período.</p>
                ) : (
                  <div className="max-h-[320px] overflow-y-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="text-xs">O.S.</TableHead>
                          <TableHead className="text-xs">Cliente</TableHead>
                          <TableHead className="text-xs text-right">Revisões</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.revisoes.map((rev) => (
                          <TableRow key={rev.orderId}>
                            <TableCell className="text-xs font-mono-tech font-bold">{rev.titulo}</TableCell>
                            <TableCell className="text-xs truncate max-w-[180px]">{rev.cliente}</TableCell>
                            <TableCell className="text-xs text-right">
                              <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-500 font-mono-tech font-bold">
                                REV{rev.totalRevisoes}
                              </span>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
