// Publicação atômica da grade (RN-29 e RN-81/RN-82 do aditivo v2.8, RN-68,
// ET-16, ET-25, CA-57, CA-58, CA-187, CA-188, CA-216, CA-248 a CA-258).
// Tudo numa transação:
//   1. trava o administrador e a execução (FOR UPDATE);
//   2. só execução encerrada, com grade validada e status coerente com o
//      resultado do motor: OTIMA_COMPROVADA pelo caminho normal;
//      VALIDA_NAO_OTIMA só com a ciência expressa do administrador, ligada ao
//      snapshot_hash da proposta (publicação excepcional, RN-81);
//   3. confere o vínculo acadêmico da proposta (F-02, RN-70, RN-68): o snapshot
//      guardado é do período e do formulário registrados na execução e confere
//      com o hash; remonta o snapshot do período com leituras FOR SHARE e exige
//      o mesmo formulário vigente e o mesmo hash: dados alterados depois da
//      geração bloqueiam a publicação;
//   4. revalida a grade guardada contra o snapshot guardado;
//   5. grava geracao_horario/aula_alocada (tabelas já usadas pelas telas de
//      horário), substituindo a versão definitiva anterior de cada semestre;
//   6. registra a decisão em registro_auditoria (RN-31, RN-82, CA-256).
// O status técnico nunca muda: a grade publicada com ciência continua
// VALIDA_NAO_OTIMA (CA-252). Nada aqui toca o motor ou a busca (RN-80).

import { hashSnapshot } from './hash';
import { buscarExecucao, marcarPublicada, type ExecucaoRegistrada, type Executor } from './repositorio';
import { carregarDadosAdmin, montarSnapshotDeDados } from './snapshotMysql';
import type { Diagnostico } from './tipos';
import { validarResultado } from './validador';

// Texto mínimo de ciência do aditivo v2.8 (seção 9); a confirmação precisa
// reproduzi-lo exatamente, junto com o snapshot_hash da proposta exibida.
export const TEXTO_CIENCIA_NAO_OTIMA =
  'Esta grade cumpre as restrições acadêmicas obrigatórias, mas a sua otimalidade completa não foi comprovada. ' +
  'Pode existir uma distribuição de preferências melhor. Confirmo que desejo publicar esta versão mesmo assim.';
export const VERSAO_CIENCIA_NAO_OTIMA = 'aditivo-v2.8/RN-81/1';

export interface ConfirmacaoNaoOtima {
  aceito: boolean;
  texto: string;
  snapshotHash: string;
}

type Geracoes = { id_semestre: number; id_geracao: number; numero_versao: number }[];

export type RecusaPublicacao = { ok: false; status: 400 | 404 | 409; codigo: string; mensagem: string; diagnosticos?: Diagnostico[] };

export type ResultadoPublicacao =
  | { ok: true; geracoes: Geracoes; aulas: number; excepcional: boolean; status_tecnico: 'OTIMA_COMPROVADA' | 'VALIDA_NAO_OTIMA' }
  | RecusaPublicacao;

async function linhas(ex: Executor, sql: string, params: unknown[] = []): Promise<any[]> {
  const [rows] = (await ex.query(sql, params)) as [any[], unknown];
  return rows;
}

const recusa = (status: 400 | 404 | 409, codigo: string, mensagem: string, diagnosticos?: Diagnostico[]): RecusaPublicacao =>
  ({ ok: false, status, codigo, mensagem, diagnosticos });

const HASH = /^[0-9a-f]{64}$/;

// Corpo da publicação (CA-216): vazio para OTIMA_COMPROVADA; para
// VALIDA_NAO_OTIMA, só { confirmacaoNaoOtima: { aceito, texto, snapshotHash } }.
// Status, custo, prova, travas e base nunca vêm do cliente.
export function lerConfirmacaoNaoOtima(corpo: unknown):
  | { ok: true; confirmacao: ConfirmacaoNaoOtima | null }
  | { ok: false; mensagem: string } {
  if (corpo === undefined || corpo === null) return { ok: true, confirmacao: null };
  if (typeof corpo !== 'object' || Array.isArray(corpo)) return { ok: false, mensagem: 'Corpo da requisição inválido' };
  const chaves = Object.keys(corpo);
  if (chaves.length === 0) return { ok: true, confirmacao: null };
  if (chaves.length !== 1 || chaves[0] !== 'confirmacaoNaoOtima') {
    return { ok: false, mensagem: 'A publicação só aceita a confirmação de ciência (confirmacaoNaoOtima); status, custo e prova vêm da execução validada' };
  }
  const c = (corpo as { confirmacaoNaoOtima: unknown }).confirmacaoNaoOtima;
  if (!c || typeof c !== 'object' || Array.isArray(c)) return { ok: false, mensagem: 'confirmacaoNaoOtima inválida' };
  const campos = Object.keys(c).sort();
  if (JSON.stringify(campos) !== JSON.stringify(['aceito', 'snapshotHash', 'texto'])) {
    return { ok: false, mensagem: 'confirmacaoNaoOtima deve conter exatamente aceito, texto e snapshotHash' };
  }
  const { aceito, texto, snapshotHash } = c as Record<string, unknown>;
  if (typeof aceito !== 'boolean' || typeof texto !== 'string' || typeof snapshotHash !== 'string' || !HASH.test(snapshotHash)) {
    return { ok: false, mensagem: 'confirmacaoNaoOtima com tipos inválidos' };
  }
  return { ok: true, confirmacao: { aceito, texto, snapshotHash } };
}

// Decisão pura de elegibilidade (antes da remontagem do snapshot): execução
// encerrada, status publicável e coerente, grade validada e, para
// VALIDA_NAO_OTIMA, ciência expressa ligada à mesma versão (CA-248 a CA-257).
export function verificarElegibilidade(exec: ExecucaoRegistrada | null, confirmacao: ConfirmacaoNaoOtima | null):
  | { ok: true; excepcional: boolean }
  | RecusaPublicacao {
  if (!exec) return recusa(404, 'EXECUCAO_INEXISTENTE', 'Execução não encontrada');
  // Repetição segura: uma execução publicada não é publicada de novo (ET-25)
  if (exec.publicada_em) return recusa(409, 'JA_PUBLICADA', 'Esta grade já foi publicada');
  if (exec.status === 'EM_PROCESSAMENTO') {
    return recusa(409, 'EXECUCAO_EM_ANDAMENTO', 'A geração ainda está em processamento; só uma execução encerrada pode ser publicada (CA-257)');
  }
  if (exec.status !== 'OTIMA_COMPROVADA' && exec.status !== 'VALIDA_NAO_OTIMA') {
    return recusa(409, 'STATUS_NAO_PUBLICAVEL', `Execução com status ${exec.status} não pode ser publicada (CA-255)`);
  }
  if (!exec.grade_validada || !exec.resultado || !exec.snapshot || !exec.snapshot_hash) {
    return recusa(409, 'GRADE_NAO_VALIDADA', 'Só uma grade completa, validada de forma independente, pode ser publicada (RN-28)');
  }
  if (exec.resultado.status !== exec.status) {
    return recusa(409, 'STATUS_INCOERENTE', 'O status registrado não confere com o resultado do motor; a publicação foi recusada (CA-188, CA-254)');
  }
  if (exec.status === 'OTIMA_COMPROVADA') {
    if (confirmacao) return recusa(400, 'CONFIRMACAO_NAO_APLICAVEL', 'A confirmação de grade não ótima só se aplica a VALIDA_NAO_OTIMA');
    return { ok: true, excepcional: false };
  }
  // VALIDA_NAO_OTIMA: publicação excepcional (RN-81); sem ciência, nada é publicado (CA-250)
  if (!confirmacao) {
    return recusa(409, 'CONFIRMACAO_NAO_OTIMA_AUSENTE',
      'A grade é válida, mas a otimalidade não foi comprovada: a publicação exige a ciência expressa do administrador (RN-81, CA-250)');
  }
  if (confirmacao.aceito !== true || confirmacao.texto !== TEXTO_CIENCIA_NAO_OTIMA) {
    return recusa(409, 'CONFIRMACAO_NAO_OTIMA_INVALIDA', 'A ciência não foi confirmada com o texto vigente; nada foi publicado (RN-81, CA-250)');
  }
  if (confirmacao.snapshotHash !== exec.snapshot_hash) {
    return recusa(409, 'CONFIRMACAO_DE_OUTRA_VERSAO',
      'A confirmação se refere a outra versão da proposta; revise a grade atual e confirme de novo (CA-253, CA-254)');
  }
  return { ok: true, excepcional: true };
}

// F-02 (RN-70, RN-68, CA-254): a proposta guardada precisa estar ligada, de
// forma coerente, ao período e ao formulário registrados na execução. Pega
// adulterações da linha (período, formulário, form_version, snapshot_hash)
// antes de qualquer remontagem; o formulário vigente é conferido depois.
export function verificarVinculoAcademico(exec: ExecucaoRegistrada): { ok: true } | RecusaPublicacao {
  const s = exec.snapshot;
  const problemas: Record<string, unknown>[] = [];
  if (!s) return recusa(409, 'GRADE_NAO_VALIDADA', 'Execução sem snapshot');
  if (s.periodo_letivo_id !== exec.periodo_letivo) {
    problemas.push({ campo: 'periodo_letivo', execucao: exec.periodo_letivo, snapshot: s.periodo_letivo_id });
  }
  if (exec.id_formulario === null || s.form_version !== String(exec.id_formulario)) {
    problemas.push({ campo: 'formulario', execucao: exec.id_formulario, snapshot: s.form_version });
  }
  if (s.snapshot_hash !== exec.snapshot_hash || hashSnapshot(s) !== exec.snapshot_hash) {
    problemas.push({ campo: 'snapshot_hash', registrado: exec.snapshot_hash });
  }
  if (problemas.length === 0) return { ok: true };
  return recusa(409, 'VINCULO_ACADEMICO_INCOMPATIVEL',
    'A proposta não está ligada de forma coerente ao período letivo e ao formulário da geração; nada foi publicado (RN-70, RN-68)',
    problemas.map((p) => ({
      categoria: 'publicacao', codigo: 'VINCULO_ACADEMICO_INCOMPATIVEL', severidade: 'erro' as const, etapa: 'publicacao',
      mensagem: `Vínculo divergente: ${String(p.campo)}`, entidades: p, natureza_evidencia: 'comprovada' as const,
    })));
}

// Detalhes gravados em registro_auditoria (RN-31, RN-82, CA-256)
export function detalhesPublicacao(exec: ExecucaoRegistrada, excepcional: boolean, geracoes: Geracoes, aulas: number) {
  const provas = exec.resultado?.prova_por_nivel ?? [];
  return {
    run_id: exec.run_id,
    snapshot_hash: exec.snapshot_hash,
    periodo_letivo: exec.periodo_letivo,
    grade_base_run_id: exec.grade_base_run_id,
    status_anterior: exec.status,
    status_final: exec.status,
    excepcional,
    niveis_comprovados: provas.filter((p) => p.comprovado).map((p) => p.nivel),
    niveis_nao_comprovados: provas.filter((p) => !p.comprovado).map((p) => p.nivel),
    motivo_termino: exec.motivo_termino,
    policy_version: exec.resultado?.policy_version ?? null,
    versao_motor: exec.resultado?.versao_motor ?? null,
    ciencia: excepcional ? { confirmada: true, texto: TEXTO_CIENCIA_NAO_OTIMA, versao: VERSAO_CIENCIA_NAO_OTIMA } : null,
    resultado: 'PUBLICADA',
    geracoes,
    aulas,
  };
}

export async function registrarAuditoria(ex: Executor, idUsuario: number, acao: string, detalhes: unknown) {
  await ex.query(
    `INSERT INTO registro_auditoria (id_usuario, acao, entidade, id_entidade, data_hora, detalhes)
     VALUES (?, ?, 'execucao_geracao', NULL, NOW(), ?)`,
    [idUsuario, acao, JSON.stringify(detalhes)],
  );
}

// Deve ser chamada com uma conexão em transação; o chamador faz commit/rollback.
export async function publicarExecucao(
  conexao: Executor, idAdmin: number, runId: string, idPublicador: number, confirmacao: ConfirmacaoNaoOtima | null = null,
): Promise<ResultadoPublicacao> {
  await conexao.query('SELECT id_usuario FROM administrador WHERE id_usuario = ? FOR UPDATE', [idAdmin]);
  const exec = await buscarExecucao(conexao, idAdmin, runId, true);
  const elegivel = verificarElegibilidade(exec, confirmacao);
  if (!elegivel.ok) return elegivel;
  if (!exec || !exec.snapshot || !exec.resultado) return recusa(409, 'GRADE_NAO_VALIDADA', 'Execução sem grade validada');
  const vinculo = verificarVinculoAcademico(exec);
  if (!vinculo.ok) return vinculo;

  // Versões vigentes: snapshot remontado com leitura bloqueante (ET-16)
  const consultar = (sql: string, params?: unknown[]) => linhas(conexao, sql, params);
  const dados = await carregarDadosAdmin(consultar, idAdmin, exec.periodo_letivo, true);
  // F-02: o formulário vigente do período precisa ser o mesmo da proposta (nova
  // edição do período = proposta obsoleta; formulário de outro período não conta)
  if (!dados.formulario || dados.formulario.id_formulario !== exec.id_formulario) {
    return recusa(409, 'SNAPSHOT_DESATUALIZADO',
      'O formulário vigente do período mudou desde a geração; gere e valide novamente antes de publicar (RN-23, CA-57, CA-253)');
  }
  const atual = montarSnapshotDeDados(dados, { runId: exec.run_id, periodoLetivo: exec.periodo_letivo });
  if (!atual.snapshot || hashSnapshot(atual.snapshot) !== exec.snapshot_hash) {
    return recusa(409, 'SNAPSHOT_DESATUALIZADO',
      'Respostas, configuração ou travas mudaram desde a geração; gere e valide novamente antes de publicar (CA-57, CA-187, CA-253)');
  }

  // Revalidação na mesma transação (CA-188, CA-216, CA-254)
  const v = validarResultado(exec.snapshot, exec.resultado, { encerradoPorPrazo: exec.motivo_termino === 'LIMITE_TEMPO_SUPERVISOR' });
  if (!v.aprovada) return recusa(409, 'REVALIDACAO_REPROVADA', 'A grade não passou na revalidação independente', v.erros);

  // Materialização nas tabelas existentes (uma linha por aula do bloco)
  const s = exec.snapshot;
  const diaLetivo = new Map((await linhas(conexao, 'SELECT id_dia_letivo, dia_semana, turno FROM dia_letivo WHERE id_admin = ?', [idAdmin]))
    .map((r) => [`${r.dia_semana}|${r.turno}`, r.id_dia_letivo]));
  const slots = new Map<string, number[]>();
  for (const r of await linhas(conexao,
    `SELECT b.turno, b.ordem, sl.id_slot FROM bloco_aula b JOIN slot_aula sl ON sl.id_bloco = b.id_bloco
      WHERE b.id_admin = ? ORDER BY b.turno, b.ordem, sl.numero_aula`, [idAdmin])) {
    const k = `${r.turno}|${r.ordem}`;
    slots.set(k, [...(slots.get(k) ?? []), r.id_slot]);
  }

  const semestreDaTurma = new Map(s.turmas.map((t) => [t.id, Number(t.semestre_id)]));
  const geracoes: { id_semestre: number; id_geracao: number; numero_versao: number }[] = [];
  for (const idSemestre of [...new Set(semestreDaTurma.values())].sort((a, b) => a - b)) {
    const [{ versao }] = await linhas(conexao,
      'SELECT COALESCE(MAX(numero_versao), 0) + 1 AS versao FROM geracao_horario WHERE id_semestre = ? FOR UPDATE', [idSemestre]);
    const anteriores = await linhas(conexao,
      "SELECT id_geracao FROM geracao_horario WHERE id_semestre = ? AND status = 'DEFINITIVO' ORDER BY numero_versao DESC", [idSemestre]);
    const [ins] = (await conexao.query(
      `INSERT INTO geracao_horario (id_semestre, id_admin, numero_versao, status, criada_em, definida_em, id_geracao_anterior, origem)
       VALUES (?, ?, ?, 'DEFINITIVO', NOW(), NOW(), ?, 'AUTOMATICA')`,
      [idSemestre, idAdmin, versao, anteriores.length ? anteriores[0].id_geracao : null])) as [{ insertId: number }, unknown];
    if (anteriores.length) {
      await conexao.query("UPDATE geracao_horario SET status = 'SUBSTITUIDO' WHERE id_semestre = ? AND status = 'DEFINITIVO' AND id_geracao <> ?",
        [idSemestre, ins.insertId]);
    }
    geracoes.push({ id_semestre: idSemestre, id_geracao: ins.insertId, numero_versao: Number(versao) });
  }

  const geracaoDoSemestre = new Map(geracoes.map((g) => [g.id_semestre, g.id_geracao]));
  let aulas = 0;
  for (const o of exec.resultado.ocupacoes) {
    const idDia = diaLetivo.get(`${o.dia}|${o.turno}`);
    const idsSlot = slots.get(`${o.turno}|${o.indice}`);
    if (!idDia || !idsSlot || idsSlot.length !== s.K) {
      return recusa(409, 'ESTRUTURA_DIVERGENTE', 'Estrutura de dias/blocos diverge do snapshot publicado');
    }
    for (const idSlot of idsSlot) {
      await conexao.query(
        `INSERT INTO aula_alocada (id_geracao, id_turma, id_materia, id_professor, id_dia_letivo, id_slot, bloqueada, origem)
         VALUES (?, ?, ?, ?, ?, ?, FALSE, 'AUTOMATICA')`,
        [geracaoDoSemestre.get(semestreDaTurma.get(o.turma_id)!), Number(o.turma_id), Number(o.disciplina_id), Number(o.professor_id), idDia, idSlot]);
      aulas++;
    }
  }

  await marcarPublicada(conexao, runId, idPublicador);
  // Mesma transação: sem registro, não há publicação (RN-82)
  await registrarAuditoria(conexao, idPublicador,
    elegivel.excepcional ? 'PUBLICACAO_GRADE_VALIDA_NAO_OTIMA' : 'PUBLICACAO_GRADE_OTIMA',
    detalhesPublicacao(exec, elegivel.excepcional, geracoes, aulas));
  return { ok: true, geracoes, aulas, excepcional: elegivel.excepcional, status_tecnico: exec.status as 'OTIMA_COMPROVADA' | 'VALIDA_NAO_OTIMA' };
}
