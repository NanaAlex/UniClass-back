// Regressões da correção de F-01 (persistência da validação com BigInt e candidato recuperável,
// RN-66) e F-02 (formulário do período, RN-70, CA-91). Motor e validador reais; o executor SQL é
// um espião que faz o que o mysql2 faria com os parâmetros (nenhum banco é necessário aqui). Os
// testes com MySQL real ficam na suíte de integração da entrega.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ExecucaoFinal } from '../src/motor/geracao';
import * as Q from '../src/motor/racional';
import * as repo from '../src/motor/repositorio';
import { carregarDadosAdmin, montarSnapshotDeDados, type DadosAdmin } from '../src/motor/snapshotMysql';
import type { ResultadoValidacao } from '../src/motor/validador';
import { montarSnapshot, prof, todos } from './apoio/fabrica';
import { resolver } from './apoio/motor';

// Executor espião: guarda SQL e parâmetros e devolve affectedRows = 1 (ou o valor pedido)
function espiao(afetadas = 1) {
  const chamadas: { sql: string; params: unknown[] }[] = [];
  return {
    chamadas,
    query: async (sql: string, params: unknown[] = []) => {
      // O mysql2 envia os parâmetros já como texto: um BigInt solto aqui seria erro de contrato
      JSON.stringify(params);
      chamadas.push({ sql, params });
      return [{ affectedRows: afetadas }, undefined];
    },
  };
}

const snapshotMinimo = () => montarSnapshot({
  K: 2,
  blocos: [['SEGUNDA', 'NOITE', 2]],
  turmas: [['T1', 'S1', 'NOITE']],
  disciplinas: [['D1', 'S1', 2], ['D2', 'S1', 2]],
  professores: [
    prof('P1', [['D1', 5], ['D2', 4]], todos('SEGUNDA', 'NOITE', 2)),
    prof('P2', [['D1', 3], ['D2', 5]], todos('SEGUNDA', 'NOITE', 2)),
  ],
});

describe('F-01: persistência do resultado validado', () => {
  it('F01-T01: concluirExecucao grava uma grade real validada (racionais BigInt) sem exceção', async () => {
    const final = await resolver(snapshotMinimo());
    assert.equal(final.status_final, 'OTIMA_COMPROVADA');
    assert.ok(final.validacao?.recomputo, 'a validação real tem recomputo');
    assert.equal(typeof final.validacao!.recomputo!.maxM!.num, 'bigint');
    const ex = espiao();
    await repo.concluirExecucao(ex, final.run_id, final);
    assert.equal(ex.chamadas.length, 1);
    const validacaoGravada = JSON.parse(String(ex.chamadas[0].params[4]));
    assert.equal(validacaoGravada.aprovada, true);
    // Representação exata: texto decimal, reconstruída em BigInt
    assert.equal(typeof validacaoGravada.recomputo.maxM.num, 'string');
    const lida = repo.validacaoDaPersistencia(validacaoGravada)!;
    assert.ok(Q.iguais(lida.recomputo!.maxM!, final.validacao!.recomputo!.maxM!));
    assert.ok(Q.iguais(lida.recomputo!.amplitude!, final.validacao!.recomputo!.amplitude!));
    assert.deepEqual(lida.recomputo!.porProfessor.map((p) => p.media && `${p.media.num}/${p.media.den}`),
      final.validacao!.recomputo!.porProfessor.map((p) => p.media && `${p.media.num}/${p.media.den}`));
  });

  it('F01-T02: precisão — zero, negativos, limites de MAX_SAFE_INTEGER, valores maiores e estruturas aninhadas', () => {
    const grandes = [0n, -7n, 1n, BigInt(Number.MAX_SAFE_INTEGER) - 1n, BigInt(Number.MAX_SAFE_INTEGER), BigInt(Number.MAX_SAFE_INTEGER) + 2n,
      12345678901234567890123456789n, -(10n ** 40n) - 3n];
    for (const n of grandes) {
      for (const d of [1n, 3n, 2n ** 64n + 1n]) {
        const r = Q.racional(n, d);
        const v: ResultadoValidacao = {
          aprovada: true, erros: [],
          recomputo: {
            C: 0, parcelas: { dia_turno: 0, disciplina: 0 }, totais: [], chave: 'x',
            porProfessor: [{ professor_id: 'P1', aulas: 2, custo: 0, media: r }, { professor_id: 'P2', aulas: 0, custo: 0, media: null }],
            maxM: r, minM: r, amplitude: Q.racional(0, 1),
          },
        };
        const texto = JSON.stringify(repo.validacaoParaPersistencia(v));
        const volta = repo.validacaoDaPersistencia(JSON.parse(texto))!;
        assert.equal(volta.recomputo!.maxM!.num, r.num, `num de ${n}/${d}`);
        assert.equal(volta.recomputo!.maxM!.den, r.den, `den de ${n}/${d}`);
        assert.equal(volta.recomputo!.porProfessor[0].media!.num, r.num);
        assert.equal(volta.recomputo!.porProfessor[1].media, null);
      }
    }
  });

  it('F01-T02: texto adulterado ou ambíguo é recusado, nunca arredondado', () => {
    const base = { aprovada: true, erros: [], recomputo: { C: 0, parcelas: { dia_turno: 0, disciplina: 0 }, totais: [], chave: 'x', porProfessor: [], minM: null, amplitude: null } };
    for (const maxM of [{ num: '1.5', den: '1' }, { num: '1e3', den: '1' }, { num: '1', den: '0' }, { num: '1', den: '-2' }, { num: 9.5, den: 1 }]) {
      assert.throws(() => repo.validacaoDaPersistencia({ ...base, recomputo: { ...base.recomputo, maxM } }), /racional/i);
    }
    // Forma antiga (inteiros JSON seguros) continua legível
    const antiga = repo.validacaoDaPersistencia({ ...base, recomputo: { ...base.recomputo, maxM: { num: 29, den: 3 } } })!;
    assert.equal(antiga.recomputo!.maxM!.num, 29n);
  });

  it('F01-T09: resultados sem grade (INCONCLUSIVA, INVIAVEL, ENTRADA_INVALIDA, ERRO_EXECUCAO) continuam gravados', async () => {
    for (const status of ['INCONCLUSIVA', 'INVIAVEL_COMPROVADA', 'ENTRADA_INVALIDA', 'ERRO_EXECUCAO'] as const) {
      const f: ExecucaoFinal = {
        run_id: 'r', snapshot_hash: 'h', status_final: status, motivo_termino: status, resultado: null, resultado_motor: null, validacao: null,
        grade_validada: false, diagnosticos: [], candidato_recuperavel: null, encerrado_por_prazo: false, duracao_execucao_ms: 10,
        tempo_primeira_grade_ms: null, detalhe_tecnico: null,
      };
      const ex = espiao();
      await repo.concluirExecucao(ex, 'r', f);
      assert.equal(ex.chamadas[0].params[0], status);
      assert.equal(ex.chamadas[0].params[4], null);
    }
  });

  it('RN-66: ERRO_EXECUCAO sem candidato novo não apaga o candidato já preservado', async () => {
    const ex = espiao();
    await repo.registrarFalhaTecnica(ex, 'r', { codigo: 'ERRO_BACKEND', mensagem: 'falha', duracaoMs: 1234, candidato: null });
    const { sql, params } = ex.chamadas[0];
    assert.match(sql, /COALESCE\(\?, candidato_recuperavel\)/);
    assert.ok(params.includes(1234), 'duração real gravada');
    assert.match(sql, /status = 'EM_PROCESSAMENTO'/, 'só a execução ainda aberta');
  });

  it('Falha de persistência não vira falso sucesso: UPDATE sem linha afetada lança erro', async () => {
    const final = await resolver(snapshotMinimo());
    await assert.rejects(repo.concluirExecucao(espiao(0), final.run_id, final), /não estava em processamento/);
  });
});

describe('F-02: formulário do período letivo', () => {
  it('a consulta do formulário vigente filtra por administrador E período (RN-70)', async () => {
    const consultas: { sql: string; params: unknown[] }[] = [];
    await carregarDadosAdmin(async (sql, params = []) => { consultas.push({ sql, params }); return []; }, 7, '2027/2');
    const doFormulario = consultas.find((c) => /FROM formulario/.test(c.sql) && /LIMIT 1/.test(c.sql))!;
    assert.match(doFormulario.sql, /periodo_letivo = \?/);
    assert.deepEqual(doFormulario.params.slice(0, 2), [7, '2027/2']);
    // Respostas só do formulário encontrado (nenhum): -1
    const respostas = consultas.find((c) => /FROM resposta_formulario WHERE/.test(c.sql))!;
    assert.deepEqual(respostas.params, [-1]);
  });

  const dados = (formulario: DadosAdmin['formulario'], extra: Partial<DadosAdmin> = {}): DadosAdmin => ({
    idAdmin: 1, cursos: [{ id_curso: 1 }], formulario, semestres: [{ id_semestre: 1, periodo_letivo: null }],
    turmas: [{ id_turma: 1, id_semestre: 1, turno: 'NOITE' }], materias: [{ id_materia: 1, id_semestre: 1, qtd_aulas_semana: 2, qtd_professores: 1 }],
    dias: [{ id_dia_letivo: 1, dia_semana: 'SEGUNDA', turno: 'NOITE' }], blocos: [{ id_bloco: 1, turno: 'NOITE', ordem: 1, qtd_aulas: 2 }],
    slots: [{ id_slot: 1, id_bloco: 1, numero_aula: 1 }, { id_slot: 2, id_bloco: 1, numero_aula: 2 }],
    professores: [], respostas: [], interesses: [], disponibilidades: [], preferencias: [], travas: [], ...extra,
  });

  it('sem formulário do período: FORMULARIO_INEXISTENTE com o período e os formulários fora dele', () => {
    const m = montarSnapshotDeDados(dados(null, { formulariosForaDoPeriodo: 2 }), { runId: 'r', periodoLetivo: '2027/2' });
    assert.equal(m.snapshot, null);
    const d = m.erros.find((e) => e.codigo === 'FORMULARIO_INEXISTENTE')!;
    assert.equal(d.entidades.periodo_letivo, '2027/2');
    assert.equal(d.entidades.formularios_de_outros_periodos, 2);
  });

  it('formulário de outro período entregue à montagem é recusado (defesa em profundidade)', () => {
    const m = montarSnapshotDeDados(dados({ id_formulario: 5, status: 'ENCERRADO', periodo_letivo: '2027/1' }), { runId: 'r', periodoLetivo: '2027/2' });
    assert.equal(m.snapshot, null);
    assert.ok(m.erros.some((e) => e.codigo === 'FORMULARIO_DE_OUTRO_PERIODO'));
  });

  it('formulário do período: snapshot com form_version e período da geração', () => {
    const m = montarSnapshotDeDados(dados({ id_formulario: 9, status: 'ABERTO', periodo_letivo: '2027/2' }), { runId: 'r', periodoLetivo: '2027/2' });
    assert.ok(m.snapshot);
    assert.equal(m.snapshot!.form_version, '9');
    assert.equal(m.snapshot!.periodo_letivo_id, '2027/2');
  });
});
