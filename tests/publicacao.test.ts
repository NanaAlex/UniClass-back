// Publicação de grades (RN-29 alterada e RN-81/RN-82 do aditivo v2.8, ET-25,
// CA-248 a CA-258, CA-187, CA-188, CA-216): decisão de elegibilidade, leitura
// estrita do corpo e fluxo transacional de publicarExecucao com um executor
// falso que responde às mesmas consultas SQL. NÃO substitui o teste em MySQL
// real (locks, isolamento, rollback e concorrência efetivos: CA-202, CA-259).

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { executarGeracao } from '../src/motor/geracao';
import { somenteAdministrador } from '../src/middlewares/autenticacao';
import {
  lerConfirmacaoNaoOtima, publicarExecucao, TEXTO_CIENCIA_NAO_OTIMA, verificarElegibilidade, type ConfirmacaoNaoOtima,
} from '../src/motor/publicacao';
import type { ExecucaoRegistrada } from '../src/motor/repositorio';
import { montarSnapshotDeDados, type DadosAdmin } from '../src/motor/snapshotMysql';
import type { ResultadoMotor, Snapshot } from '../src/motor/tipos';

const RUN = '6f1d2c3b-4a59-4e8f-9a10-0b1c2d3e4f50';

// Curso pequeno (2 turmas, 3 disciplinas, 3 professores), com K=2
const dados = (): DadosAdmin => ({
  idAdmin: 1,
  cursos: [],
  formulario: { id_formulario: 10, status: 'ENCERRADO' },
  semestres: [{ id_semestre: 1, periodo_letivo: '2027/1' }],
  turmas: [{ id_turma: 11, id_semestre: 1, turno: 'NOITE' }, { id_turma: 12, id_semestre: 1, turno: 'NOITE' }],
  materias: [
    { id_materia: 21, id_semestre: 1, qtd_aulas_semana: 2, qtd_professores: 1 },
    { id_materia: 22, id_semestre: 1, qtd_aulas_semana: 2, qtd_professores: 1 },
  ],
  dias: [{ id_dia_letivo: 31, dia_semana: 'SEGUNDA', turno: 'NOITE' }, { id_dia_letivo: 32, dia_semana: 'TERCA', turno: 'NOITE' }],
  blocos: [{ id_bloco: 41, turno: 'NOITE', ordem: 1, qtd_aulas: 2 }, { id_bloco: 42, turno: 'NOITE', ordem: 2, qtd_aulas: 2 }],
  slots: [
    { id_slot: 411, id_bloco: 41, numero_aula: 1 }, { id_slot: 412, id_bloco: 41, numero_aula: 2 },
    { id_slot: 421, id_bloco: 42, numero_aula: 1 }, { id_slot: 422, id_bloco: 42, numero_aula: 2 },
  ],
  professores: [{ id_usuario: 51, nome: 'Ana' }, { id_usuario: 52, nome: 'Bruno' }, { id_usuario: 53, nome: 'Carla' }],
  respostas: [
    { id_resposta: 61, id_professor: 51, status: 'ENVIADA' },
    { id_resposta: 62, id_professor: 52, status: 'ENVIADA' },
    { id_resposta: 63, id_professor: 53, status: 'ENVIADA' },
  ],
  interesses: [
    { id_resposta: 61, id_materia: 21, nota_interesse: 5 }, { id_resposta: 61, id_materia: 22, nota_interesse: 3 },
    { id_resposta: 62, id_materia: 22, nota_interesse: 5 }, { id_resposta: 62, id_materia: 21, nota_interesse: 2 },
    { id_resposta: 63, id_materia: 21, nota_interesse: 4 }, { id_resposta: 63, id_materia: 22, nota_interesse: 4 },
  ],
  disponibilidades: [61, 62, 63].flatMap((r) => [31, 32].flatMap((d) => [411, 412, 421, 422].map((s) => ({ id_resposta: r, id_dia_letivo: d, id_slot: s, disponivel: 1 })))),
  preferencias: [
    { id_resposta: 61, id_dia_letivo: 31, nota: 5 }, { id_resposta: 61, id_dia_letivo: 32, nota: 2 },
    { id_resposta: 62, id_dia_letivo: 31, nota: 3 }, { id_resposta: 62, id_dia_letivo: 32, nota: 5 },
    { id_resposta: 63, id_dia_letivo: 31, nota: 4 }, { id_resposta: 63, id_dia_letivo: 32, nota: 4 },
  ],
  travas: [],
});

const snapshotDe = (d: DadosAdmin): Snapshot => montarSnapshotDeDados(d, { runId: RUN, periodoLetivo: '2027/1' }).snapshot!;

// Grade real do motor (instância pequena: ótimo comprovado em milissegundos)
let cache: { snapshot: Snapshot; resultado: ResultadoMotor } | null = null;
async function gradeOtima() {
  if (!cache) {
    const snapshot = snapshotDe(dados());
    const e = await executarGeracao(snapshot);
    assert.equal(e.status_final, 'OTIMA_COMPROVADA');
    cache = { snapshot, resultado: e.resultado_motor! };
  }
  return structuredClone(cache);
}

// Mesmo resultado como execução encerrada por prazo antes da prova do nível 4
function comoValidaNaoOtima(r: ResultadoMotor): ResultadoMotor {
  return {
    ...r, status: 'VALIDA_NAO_OTIMA', motivo_termino: 'LIMITE_TEMPO', limites_atingidos: ['TEMPO'],
    prova_por_nivel: r.prova_por_nivel.map((p) => (p.nivel === 4 ? { ...p, comprovado: false, estado: 'NAO_COMPROVADO_LIMITE_TEMPO' as const } : p)),
  };
}

function linhaExecucao(snapshot: Snapshot, resultado: ResultadoMotor, extra: Record<string, unknown> = {}) {
  return {
    run_id: RUN, id_admin: 1, curso_id: 'adm-1', periodo_letivo: '2027/1', id_formulario: 10,
    snapshot_hash: snapshot.snapshot_hash, snapshot, status: resultado.status, motivo_termino: resultado.motivo_termino,
    grade_validada: 1, resultado, validacao: null, diagnosticos: [], candidato_recuperavel: null, contexto_formulario: null,
    confirmacao_antecipada: 0, grade_base_run_id: null, duracao_ms: 10, tempo_primeira_grade_ms: 5,
    iniciada_em: '2027-01-01 10:00:00.000', concluida_em: '2027-01-01 10:00:01.000', publicada_em: null,
    ...extra,
  };
}

const registro = (linha: ReturnType<typeof linhaExecucao>): ExecucaoRegistrada => ({
  ...linha, grade_validada: linha.grade_validada === 1, confirmacao_antecipada: false,
} as unknown as ExecucaoRegistrada);

const confirmacaoValida = (snapshot: Snapshot): ConfirmacaoNaoOtima => ({ aceito: true, texto: TEXTO_CIENCIA_NAO_OTIMA, snapshotHash: snapshot.snapshot_hash });

// Executor falso: responde às consultas reais de publicarExecucao e registra as escritas
function executorFalso(exec: unknown, remontagem: DadosAdmin = dados()) {
  const escritas: { sql: string; params: unknown[] }[] = [];
  let id = 900;
  const blocoSlots = remontagem.slots.map((s) => {
    const b = remontagem.blocos.find((x) => x.id_bloco === s.id_bloco)!;
    return { turno: b.turno, ordem: b.ordem, id_slot: s.id_slot, numero_aula: s.numero_aula };
  }).sort((a, b) => a.ordem - b.ordem || a.numero_aula - b.numero_aula);
  const query = async (sqlBruto: string, params: unknown[] = []) => {
    const sql = sqlBruto.replace(/\s+/g, ' ').trim();
    const r = (linhas: unknown) => [linhas, []];
    if (/^(INSERT|UPDATE)/.test(sql)) {
      escritas.push({ sql, params });
      return /^INSERT INTO geracao_horario/.test(sql) ? r({ insertId: ++id }) : r({ affectedRows: 1 });
    }
    if (/FROM administrador/.test(sql)) return r([{ id_usuario: 1 }]);
    if (/FROM execucao_geracao/.test(sql)) return r(exec ? [exec] : []);
    if (/FROM curso/.test(sql)) return r(remontagem.cursos);
    if (/FROM formulario/.test(sql)) return r(remontagem.formulario ? [remontagem.formulario] : []);
    if (/FROM semestre s/.test(sql)) return r(remontagem.semestres);
    if (/FROM turma t/.test(sql)) return r(remontagem.turmas);
    if (/FROM materia m/.test(sql)) return r(remontagem.materias);
    if (/FROM dia_letivo/.test(sql)) return r(remontagem.dias);
    if (/FROM bloco_aula b JOIN slot_aula/.test(sql)) return r(blocoSlots);
    if (/FROM slot_aula sl JOIN bloco_aula/.test(sql)) return r(remontagem.slots);
    if (/FROM bloco_aula WHERE/.test(sql)) return r(remontagem.blocos);
    if (/FROM vinculo_professor_admin/.test(sql)) return r(remontagem.professores);
    if (/FROM resposta_formulario WHERE/.test(sql)) return r(remontagem.respostas);
    if (/interesse_materia/.test(sql)) return r(remontagem.interesses);
    if (/disponibilidade_horario/.test(sql)) return r(remontagem.disponibilidades);
    if (/preferencia_turno/.test(sql)) return r(remontagem.preferencias);
    if (/FROM trava_geracao/.test(sql)) return r(remontagem.travas);
    if (/COALESCE\(MAX\(numero_versao\)/.test(sql)) return r([{ versao: 1 }]);
    if (/status = 'DEFINITIVO' ORDER BY/.test(sql)) return r([]);
    throw new Error(`consulta não prevista no teste: ${sql.slice(0, 90)}`);
  };
  return { query, escritas };
}

const auditoria = (escritas: { sql: string; params: unknown[] }[]) =>
  escritas.filter((e) => e.sql.startsWith('INSERT INTO registro_auditoria')).map((e) => ({ acao: e.params[1], detalhes: JSON.parse(String(e.params[2])) }));

describe('Corpo da publicação (CA-216, ET-25)', () => {
  it('corpo vazio é aceito (caminho normal) e campos extras são recusados', () => {
    assert.deepEqual(lerConfirmacaoNaoOtima(undefined), { ok: true, confirmacao: null });
    assert.deepEqual(lerConfirmacaoNaoOtima({}), { ok: true, confirmacao: null });
    assert.equal(lerConfirmacaoNaoOtima({ status: 'OTIMA_COMPROVADA' }).ok, false);
    assert.equal(lerConfirmacaoNaoOtima({ confirmacaoNaoOtima: { aceito: true, texto: 'x', snapshotHash: 'a'.repeat(64) }, C: 1 }).ok, false);
    assert.equal(lerConfirmacaoNaoOtima({ confirmacaoNaoOtima: { aceito: true, texto: 'x', snapshotHash: 'a'.repeat(64), status: 'x' } }).ok, false);
    assert.equal(lerConfirmacaoNaoOtima({ confirmacaoNaoOtima: { aceito: 'sim', texto: 'x', snapshotHash: 'a'.repeat(64) } }).ok, false);
    assert.equal(lerConfirmacaoNaoOtima({ confirmacaoNaoOtima: { aceito: true, texto: 'x', snapshotHash: 'curto' } }).ok, false);
  });

  it('a confirmação bem formada é lida sem interpretação (aceito=false continua falso)', () => {
    const c = { aceito: false, texto: TEXTO_CIENCIA_NAO_OTIMA, snapshotHash: 'b'.repeat(64) };
    assert.deepEqual(lerConfirmacaoNaoOtima({ confirmacaoNaoOtima: c }), { ok: true, confirmacao: c });
  });
});

describe('Elegibilidade da publicação (CA-248 a CA-257)', () => {
  it('CA-255: INCONCLUSIVA, INVIAVEL_COMPROVADA, ENTRADA_INVALIDA e ERRO_EXECUCAO são recusados', async () => {
    const { snapshot, resultado } = await gradeOtima();
    for (const status of ['INCONCLUSIVA', 'INVIAVEL_COMPROVADA', 'ENTRADA_INVALIDA', 'ERRO_EXECUCAO']) {
      const r = verificarElegibilidade(registro(linhaExecucao(snapshot, resultado, { status, grade_validada: 0 })), confirmacaoValida(snapshot));
      assert.equal(r.ok, false);
      if (!r.ok) assert.equal(r.codigo, 'STATUS_NAO_PUBLICAVEL', status);
    }
  });

  it('CA-255: incumbente recuperado de falha técnica (ERRO_EXECUCAO com grade válida) não é publicável', async () => {
    const { snapshot, resultado } = await gradeOtima();
    const r = verificarElegibilidade(
      registro(linhaExecucao(snapshot, comoValidaNaoOtima(resultado), { status: 'ERRO_EXECUCAO', grade_validada: 0 })), confirmacaoValida(snapshot));
    assert.equal(r.ok, false);
  });

  it('CA-257: execução em processamento não é publicável', async () => {
    const { snapshot, resultado } = await gradeOtima();
    const r = verificarElegibilidade(registro(linhaExecucao(snapshot, resultado, { status: 'EM_PROCESSAMENTO', grade_validada: 0 })), null);
    assert.ok(!r.ok && r.codigo === 'EXECUCAO_EM_ANDAMENTO');
  });

  it('CA-250: sem confirmação, com aceito=false ou com outro texto, nada é publicado', async () => {
    const { snapshot, resultado } = await gradeOtima();
    const exec = registro(linhaExecucao(snapshot, comoValidaNaoOtima(resultado)));
    const sem = verificarElegibilidade(exec, null);
    assert.ok(!sem.ok && sem.codigo === 'CONFIRMACAO_NAO_OTIMA_AUSENTE');
    const cancelada = verificarElegibilidade(exec, { ...confirmacaoValida(snapshot), aceito: false });
    assert.ok(!cancelada.ok && cancelada.codigo === 'CONFIRMACAO_NAO_OTIMA_INVALIDA');
    const outroTexto = verificarElegibilidade(exec, { ...confirmacaoValida(snapshot), texto: 'Confirmo.' });
    assert.ok(!outroTexto.ok && outroTexto.codigo === 'CONFIRMACAO_NAO_OTIMA_INVALIDA');
  });

  it('CA-253/CA-254: confirmação de outra versão (snapshot_hash diferente) é recusada', async () => {
    const { snapshot, resultado } = await gradeOtima();
    const r = verificarElegibilidade(registro(linhaExecucao(snapshot, comoValidaNaoOtima(resultado))), { ...confirmacaoValida(snapshot), snapshotHash: 'c'.repeat(64) });
    assert.ok(!r.ok && r.codigo === 'CONFIRMACAO_DE_OUTRA_VERSAO');
  });

  it('CA-188/CA-254: status gravado diferente do resultado do motor é recusado', async () => {
    const { snapshot, resultado } = await gradeOtima();
    const r = verificarElegibilidade(registro(linhaExecucao(snapshot, comoValidaNaoOtima(resultado), { status: 'OTIMA_COMPROVADA' })), null);
    assert.ok(!r.ok && r.codigo === 'STATUS_INCOERENTE');
  });

  it('OTIMA_COMPROVADA segue o caminho normal e não aceita confirmação de não ótima', async () => {
    const { snapshot, resultado } = await gradeOtima();
    const exec = registro(linhaExecucao(snapshot, resultado));
    assert.deepEqual(verificarElegibilidade(exec, null), { ok: true, excepcional: false });
    const r = verificarElegibilidade(exec, confirmacaoValida(snapshot));
    assert.ok(!r.ok && r.codigo === 'CONFIRMACAO_NAO_APLICAVEL');
  });

  it('CA-248: VALIDA_NAO_OTIMA validada, com ciência expressa da mesma versão, é elegível como publicação excepcional', async () => {
    const { snapshot, resultado } = await gradeOtima();
    assert.deepEqual(verificarElegibilidade(registro(linhaExecucao(snapshot, comoValidaNaoOtima(resultado))), confirmacaoValida(snapshot)),
      { ok: true, excepcional: true });
  });

  it('repetição segura: execução já publicada não é publicada de novo (ET-25)', async () => {
    const { snapshot, resultado } = await gradeOtima();
    const r = verificarElegibilidade(registro(linhaExecucao(snapshot, resultado, { publicada_em: '2027-01-02 09:00:00' })), null);
    assert.ok(!r.ok && r.codigo === 'JA_PUBLICADA');
  });
});

describe('Fluxo transacional de publicarExecucao (executor falso; MySQL real não testado)', () => {
  it('CA-248/CA-252/CA-256: publica VALIDA_NAO_OTIMA com ciência, mantém o status e grava a auditoria completa', async () => {
    const { snapshot, resultado } = await gradeOtima();
    const valida = comoValidaNaoOtima(resultado);
    const ex = executorFalso(linhaExecucao(snapshot, valida));
    const r = await publicarExecucao(ex, 1, RUN, 1, confirmacaoValida(snapshot));
    assert.ok(r.ok, JSON.stringify(r));
    if (!r.ok) return;
    assert.equal(r.excepcional, true);
    assert.equal(r.status_tecnico, 'VALIDA_NAO_OTIMA');
    // O status técnico nunca é alterado; só publicada_em/id_publicador
    assert.ok(ex.escritas.some((e) => /^UPDATE execucao_geracao SET publicada_em/.test(e.sql)));
    assert.ok(!ex.escritas.some((e) => /SET status/.test(e.sql)), 'publicação não pode alterar o status');
    assert.equal(ex.escritas.filter((e) => e.sql.startsWith('INSERT INTO aula_alocada')).length, valida.ocupacoes.length * snapshot.K);
    const [aud] = auditoria(ex.escritas);
    assert.equal(aud.acao, 'PUBLICACAO_GRADE_VALIDA_NAO_OTIMA');
    assert.equal(aud.detalhes.run_id, RUN);
    assert.equal(aud.detalhes.snapshot_hash, snapshot.snapshot_hash);
    assert.equal(aud.detalhes.status_anterior, 'VALIDA_NAO_OTIMA');
    assert.equal(aud.detalhes.status_final, 'VALIDA_NAO_OTIMA');
    assert.deepEqual(aud.detalhes.niveis_comprovados, [1, 2, 3]);
    assert.deepEqual(aud.detalhes.niveis_nao_comprovados, [4]);
    assert.equal(aud.detalhes.ciencia.texto, TEXTO_CIENCIA_NAO_OTIMA);
    assert.equal(aud.detalhes.ciencia.confirmada, true);
    assert.ok(aud.detalhes.policy_version && aud.detalhes.versao_motor);
  });

  it('CA-58: OTIMA_COMPROVADA continua publicável pelo caminho normal, com auditoria', async () => {
    const { snapshot, resultado } = await gradeOtima();
    const ex = executorFalso(linhaExecucao(snapshot, resultado));
    const r = await publicarExecucao(ex, 1, RUN, 1, null);
    assert.ok(r.ok && !r.excepcional && r.status_tecnico === 'OTIMA_COMPROVADA');
    assert.equal(auditoria(ex.escritas)[0].acao, 'PUBLICACAO_GRADE_OTIMA');
  });

  it('CA-250: VALIDA_NAO_OTIMA sem confirmação não escreve nada', async () => {
    const { snapshot, resultado } = await gradeOtima();
    const ex = executorFalso(linhaExecucao(snapshot, comoValidaNaoOtima(resultado)));
    const r = await publicarExecucao(ex, 1, RUN, 1, null);
    assert.ok(!r.ok && r.codigo === 'CONFIRMACAO_NAO_OTIMA_AUSENTE');
    assert.deepEqual(ex.escritas, []);
  });

  it('CA-253/CA-187: dado alterado depois da geração (snapshot remontado diferente) bloqueia sem escrever', async () => {
    const { snapshot, resultado } = await gradeOtima();
    const alterado = dados();
    alterado.preferencias[0] = { ...alterado.preferencias[0], nota: 1 };
    const ex = executorFalso(linhaExecucao(snapshot, comoValidaNaoOtima(resultado)), alterado);
    const r = await publicarExecucao(ex, 1, RUN, 1, confirmacaoValida(snapshot));
    assert.ok(!r.ok && r.codigo === 'SNAPSHOT_DESATUALIZADO');
    assert.deepEqual(ex.escritas, []);
  });

  it('CA-254: custo adulterado no resultado guardado é reprovado na revalidação, sem escrita', async () => {
    const { snapshot, resultado } = await gradeOtima();
    const adulterado = { ...comoValidaNaoOtima(resultado), C: resultado.C! - 1 };
    const ex = executorFalso(linhaExecucao(snapshot, adulterado));
    const r = await publicarExecucao(ex, 1, RUN, 1, confirmacaoValida(snapshot));
    assert.ok(!r.ok && r.codigo === 'REVALIDACAO_REPROVADA');
    assert.deepEqual(ex.escritas, []);
  });

  it('CA-254: prova adulterada (VALIDA_NAO_OTIMA com nível 4 fora da hierarquia) é reprovada', async () => {
    const { snapshot, resultado } = await gradeOtima();
    const v = comoValidaNaoOtima(resultado);
    const adulterado = { ...v, prova_por_nivel: v.prova_por_nivel.map((p) => (p.nivel === 2 ? { ...p, comprovado: false, estado: 'NAO_COMPROVADO_LIMITE_TEMPO' as const } : p)) };
    const ex = executorFalso(linhaExecucao(snapshot, adulterado));
    const r = await publicarExecucao(ex, 1, RUN, 1, confirmacaoValida(snapshot));
    assert.ok(!r.ok && r.codigo === 'REVALIDACAO_REPROVADA');
  });

  it('execução de outro administrador não é encontrada (escopo por id_admin)', async () => {
    const ex = executorFalso(null);
    const r = await publicarExecucao(ex, 2, RUN, 2, null);
    assert.ok(!r.ok && r.status === 404);
  });
});

describe('Perfil autorizado (CA-251)', () => {
  it('usuário sem perfil de administrador é negado antes do controller, mesmo com confirmação no corpo', () => {
    let status = 0;
    let seguiu = false;
    const resposta = { locals: { usuario: { tipoUsuario: 'PROFESSOR' } }, status: (s: number) => { status = s; return { json: () => undefined }; } };
    somenteAdministrador({ body: { confirmacaoNaoOtima: { aceito: true } } } as never, resposta as never, () => { seguiu = true; });
    assert.equal(status, 403);
    assert.equal(seguiu, false);
  });
});
