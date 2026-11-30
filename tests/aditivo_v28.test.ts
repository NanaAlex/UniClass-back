// Aditivo v2.8, método A (ET-20, ET-21, RN-83, RN-84): restrições docentes
// redundantes, prechecagens de impossibilidade comprovada e etapa exata do
// diagnóstico (CA-222 a CA-229). Motor real pelo supervisor (como a API).

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ExecucaoFinal } from '../src/motor/geracao';
import type { Dia, Trava } from '../src/motor/tipos';
import { montarSnapshot, prof, todos, type BlocoCurto } from './apoio/fabrica';
import { compararComOraculo } from './apoio/diferencial';
import { resolver } from './apoio/motor';

const SEIS: Dia[] = ['SEGUNDA', 'TERCA', 'QUARTA', 'QUINTA', 'SEXTA', 'SABADO'];

const diags = (e: ExecucaoFinal) => (e.resultado_motor?.diagnosticos ?? e.diagnosticos).map((d) => ({ codigo: d.codigo, etapa: d.etapa, entidades: d.entidades as Record<string, unknown> }));

function inviavelCom(e: ExecucaoFinal, codigo: string, etapa: string) {
  assert.equal(e.status_final, 'INVIAVEL_COMPROVADA', `status ${e.status_final}`);
  const d = diags(e).find((x) => x.codigo === codigo);
  assert.ok(d, `diagnóstico ${codigo} ausente: ${JSON.stringify(diags(e))}`);
  assert.equal(d!.etapa, etapa);
  return d!;
}

// Professor único elegível com teto/K + 1 blocos em três disciplinas (família "teto")
function teto(K: number) {
  const cap = Math.floor(40 / K);
  const total = cap + 1;
  const a = Math.ceil(total / 3); const b = Math.ceil((total - a) / 2); const c = total - a - b;
  return montarSnapshot({
    K, blocos: SEIS.map((d) => [d, 'NOITE', 7]), turmas: [['T1', 'S1', 'NOITE']],
    disciplinas: [['D1', 'S1', a * K], ['D2', 'S1', b * K], ['D3', 'S1', c * K]],
    professores: [prof('P1', [['D1', 5], ['D2', 5], ['D3', 5]], SEIS.flatMap((d) => todos(d, 'NOITE', 7)))],
  });
}

describe('CA-222/CA-225/CA-228: teto obrigatório antecipado, em aulas, para K = 1..4', () => {
  for (const K of [1, 2, 3, 4]) {
    it(`K=${K}: obrigações de candidato único acima de 40 aulas → INVIAVEL_COMPROVADA na prechecagem`, async () => {
      const e = await resolver(teto(K), 30);
      const d = inviavelCom(e, 'CARGA_OBRIGATORIA_EXCEDE_TETO', 'prechecagem');
      assert.equal(d.entidades.unidade, 'aulas');
      assert.equal(d.entidades.teto_aulas, 40);
      assert.equal(d.entidades.aulas, (Math.floor(40 / K) + 1) * K);
      assert.equal(e.resultado_motor?.estatisticas.nos, 0, 'sem busca');
    });
  }
});

describe('CA-223/CA-224: coordenadas distintas do professor', () => {
  const duasTurmas = (blocosP: BlocoCurto[], travas: Trava[] = []) => montarSnapshot({
    K: 2, blocos: [['SEGUNDA', 'NOITE', 2]], turmas: [['T1', 'S1', 'NOITE'], ['T2', 'S1', 'NOITE']],
    disciplinas: [['D1', 'S1', 2]], professores: [prof('P1', [['D1', 5]], blocosP)], travas,
  });

  it('CA-223: P único elegível nas duas turmas e uma só coordenada: ela conta uma vez (2 blocos > 1)', async () => {
    const e = await resolver(duasTurmas([['SEGUNDA', 'NOITE', 1]]), 30);
    const d = inviavelCom(e, 'COORDENADAS_DOCENTES_INSUFICIENTES', 'prechecagem');
    assert.equal(d.entidades.coordenadas_disponiveis, 1);
    assert.equal(d.entidades.blocos_exigidos, 2);
  });

  it('CA-223: com duas coordenadas a mesma instância é viável', async () => {
    const e = await resolver(duasTurmas(todos('SEGUNDA', 'NOITE', 2)), 30);
    assert.equal(e.status_final, 'OTIMA_COMPROVADA');
  });

  it('CA-224: vaga travada só da turma T1 não exclui P da mesma coordenada na turma T2', async () => {
    const vaga: Trava = { id: 'vt1', tipo: 'vaga_turma', origem_versao: 'base', alvo: { turma_id: 'T1', dia: 'SEGUNDA', turno: 'NOITE', indice: 1 }, valor_fixo: null };
    const e = await resolver(duasTurmas(todos('SEGUNDA', 'NOITE', 2), [vaga]), 30);
    assert.equal(e.status_final, 'OTIMA_COMPROVADA');
    const oc = e.resultado!.ocupacoes;
    assert.ok(oc.some((o) => o.turma_id === 'T2' && o.indice === 1 && o.professor_id === 'P1'), JSON.stringify(oc));
    assert.ok(!oc.some((o) => o.turma_id === 'T1' && o.indice === 1));
  });
});

describe('CA-226: travas que fixam professor e parte da carga não são contadas duas vezes', () => {
  it('K=4 (teto 10 blocos): 2 blocos de T1/D1 (1 travado) + 8 de T2/D2, ambos só de P → exatamente 10, viável', async () => {
    const oc: Trava = { id: 'oc1', tipo: 'ocupacao', origem_versao: 'base', alvo: { turma_id: 'T1', dia: 'SEGUNDA', turno: 'NOITE', indice: 1 }, valor_fixo: { disciplina_id: 'D1', professor_id: 'P1' } };
    const s = montarSnapshot({
      K: 4, blocos: SEIS.map((d) => [d, 'NOITE', 2]), turmas: [['T1', 'S1', 'NOITE'], ['T2', 'S2', 'NOITE']],
      disciplinas: [['D1', 'S1', 8], ['D2', 'S2', 32]],
      professores: [prof('P1', [['D1', 5], ['D2', 5]], SEIS.flatMap((d) => todos(d, 'NOITE', 2)))], travas: [oc],
    });
    const e = await resolver(s, 30);
    assert.equal(e.status_final, 'OTIMA_COMPROVADA', JSON.stringify(diags(e)));
    assert.equal(e.resultado!.aulas_por_professor.find((p) => p.professor_id === 'P1')!.aulas, 40);
  });
});

describe('CA-227: mínimo docente (Hall) preservado', () => {
  it('cada participante com uma disciplina distinta e possível → ótimo, sem falsa inviabilidade', async () => {
    const s = montarSnapshot({
      K: 2, blocos: [['SEGUNDA', 'NOITE', 3]], turmas: [['T1', 'S1', 'NOITE']], disciplinas: [['D1', 'S1', 2], ['D2', 'S1', 2], ['D3', 'S1', 2]],
      professores: [prof('P1', [['D1', 5], ['D2', 3]], todos('SEGUNDA', 'NOITE', 3)), prof('P2', [['D2', 5], ['D3', 2]], todos('SEGUNDA', 'NOITE', 3)), prof('P3', [['D3', 5], ['D1', 1]], todos('SEGUNDA', 'NOITE', 3))],
    });
    const e = await resolver(s, 30);
    assert.equal(e.status_final, 'OTIMA_COMPROVADA');
    assert.equal(new Set(e.resultado!.ocupacoes.map((o) => o.professor_id)).size, 3);
  });
});

describe('RN-83: famílias de inviabilidade da auditoria provadas antes da busca', () => {
  it('pombal de coordenadas (n=12): P precisa de 13 blocos e só tem 12 coordenadas', async () => {
    const dias: Dia[] = ['SEGUNDA', 'TERCA', 'QUARTA', 'QUINTA', 'SEXTA'];
    const ordem: BlocoCurto[] = [];
    for (let i = 1; i <= 6; i++) for (const d of dias) ordem.push([d, 'NOITE', i]);
    const s = montarSnapshot({
      K: 1, blocos: dias.map((d) => [d, 'NOITE', 6]), turmas: [['T1', 'S1', 'NOITE'], ['T2', 'S2', 'NOITE']],
      disciplinas: [['D1', 'S1', 7], ['D3', 'S1', 2], ['D2', 'S2', 6], ['D4', 'S2', 2]],
      professores: [prof('P', [['D1', 5], ['D2', 5]], ordem.slice(0, 12)), prof('Q', [['D3', 5], ['D4', 5]], dias.flatMap((d) => todos(d, 'NOITE', 6)))],
    });
    const e = await resolver(s, 30);
    inviavelCom(e, 'COORDENADAS_DOCENTES_INSUFICIENTES', 'prechecagem');
  });

  it('turma com posições sem nenhum professor elegível (variante 1 do INV-11)', async () => {
    const s = montarSnapshot({
      K: 2, blocos: [['SEGUNDA', 'NOITE', 3]], turmas: [['T1', 'S1', 'NOITE']], disciplinas: [['D1', 'S1', 2], ['D2', 'S1', 2], ['D3', 'S1', 2]],
      professores: ['P1', 'P2', 'P3'].map((p) => prof(p, [['D1', 5], ['D2', 4], ['D3', 3]], todos('SEGUNDA', 'NOITE', 2))),
    });
    const e = await resolver(s, 30);
    const d = inviavelCom(e, 'POSICOES_COM_DOCENTE_INSUFICIENTES', 'prechecagem');
    assert.equal(d.entidades.posicoes_com_docente, 2);
  });
});

describe('CA-229: etapa exata do diagnóstico de inviabilidade', () => {
  it('propagação: tetos somados abaixo da demanda (2 × 40 aulas para 82), sem candidato único', async () => {
    const tb = SEIS.flatMap((d) => todos(d, 'NOITE', 7));
    const p = (id: string) => ({ id, disciplinas: [['D1', 5], ['D2', 4], ['D3', 3]] as [string, number][], blocos: tb, notas: SEIS.map((d) => [d, 'NOITE', 5] as [Dia, 'NOITE', number]) });
    const s = montarSnapshot({
      K: 1, blocos: SEIS.map((d) => [d, 'NOITE', 7]), turmas: [['T1', 'S1', 'NOITE'], ['T2', 'S1', 'NOITE']],
      disciplinas: [['D1', 'S1', 14], ['D2', 'S1', 14], ['D3', 'S1', 13]], professores: [p('P1'), p('P2')],
    });
    const e = await resolver(s, 30);
    inviavelCom(e, 'INVIAVEL_POR_PROPAGACAO', 'propagacao');
  });

  it('busca: empacotamento impossível (7, 7 e 6 blocos para dois professores de teto 10, K=4)', async () => {
    const tb = SEIS.flatMap((d) => todos(d, 'NOITE', 2));
    const p = (id: string) => ({ id, disciplinas: [['D1', 5], ['D2', 4], ['D3', 3]] as [string, number][], blocos: tb, notas: SEIS.map((d) => [d, 'NOITE', 5] as [Dia, 'NOITE', number]) });
    const s = montarSnapshot({
      K: 4, blocos: SEIS.map((d) => [d, 'NOITE', 2]), turmas: [['T1', 'S1', 'NOITE'], ['T2', 'S2', 'NOITE'], ['T3', 'S3', 'NOITE']],
      disciplinas: [['D1', 'S1', 28], ['D2', 'S2', 28], ['D3', 'S3', 24]], professores: [p('P1'), p('P2')],
    });
    const e = await resolver(s, 30);
    inviavelCom(e, 'BUSCA_ESGOTADA', 'busca');
  });
});

// Achado da implementação do aditivo (diferencial perto do teto): na v2.7 a checagem de
// escassez tomava inf(NB) como carga já comprometida; a partir do nível 2 as restrições de
// média fixam NB antes de os blocos serem colocados e a checagem podava ramos viáveis, de
// modo que o nível 4 declarava COMPROVADO com uma chave canônica maior que a mínima.
describe('Nível 4 com a capacidade livre corrigida (carga comprometida = Σ inf(N) dos grupos)', () => {
  const DIAS5: Dia[] = ['SEGUNDA', 'TERCA', 'QUARTA', 'QUINTA', 'SEXTA'];
  const nb = (d: Dia, i: number): BlocoCurto => [d, 'NOITE', i];
  const casos: [string, () => ReturnType<typeof montarSnapshot>][] = [
    ['semente 10: um professor com 8 blocos nas suas 8 coordenadas, trava D12 em TERCA/2 (v2.7 punha D12 em TERCA/1)', () => montarSnapshot({
      K: 4, blocos: DIAS5.map((d) => [d, 'NOITE', 2]), turmas: [['T1', 'S1', 'NOITE']],
      disciplinas: [['D11', 'S1', 16], ['D12', 'S1', 16]],
      professores: [{ id: 'P1', disciplinas: [['D11', 3], ['D12', 2]],
        blocos: [nb('SEGUNDA', 1), nb('TERCA', 1), nb('TERCA', 2), nb('QUARTA', 1), nb('QUARTA', 2), nb('QUINTA', 2), nb('SEXTA', 1), nb('SEXTA', 2)],
        notas: [['SEGUNDA', 'NOITE', 3], ['TERCA', 'NOITE', 1], ['QUARTA', 'NOITE', 2], ['QUINTA', 'NOITE', 4], ['SEXTA', 'NOITE', 1]] }],
      travas: [{ id: 'oc1', tipo: 'ocupacao', origem_versao: 'base', alvo: { turma_id: 'T1', dia: 'TERCA', turno: 'NOITE', indice: 2 }, valor_fixo: { disciplina_id: 'D12', professor_id: 'P1' } }],
    })],
    ['semente 285: um professor, 8 blocos em 10 coordenadas, três disciplinas, sem travas', () => montarSnapshot({
      K: 4, blocos: SEIS.map((d) => [d, 'NOITE', 2]), turmas: [['T1', 'S1', 'NOITE']],
      disciplinas: [['D11', 'S1', 16], ['D12', 'S1', 12], ['D13', 'S1', 4]],
      professores: [{ id: 'P1', disciplinas: [['D11', 2], ['D12', 2], ['D13', 2]],
        blocos: [nb('SEGUNDA', 1), nb('SEGUNDA', 2), nb('TERCA', 1), nb('TERCA', 2), nb('QUARTA', 2), nb('QUINTA', 1), nb('QUINTA', 2), nb('SEXTA', 1), nb('SEXTA', 2), nb('SABADO', 2)],
        notas: [['SEGUNDA', 'NOITE', 2], ['TERCA', 'NOITE', 4], ['QUARTA', 'NOITE', 3], ['QUINTA', 'NOITE', 4], ['SEXTA', 'NOITE', 3], ['SABADO', 'NOITE', 3]] }],
    })],
  ];
  for (const [nome, snap] of casos) {
    it(`${nome}: concorda com o oráculo exaustivo (status, C, médias e chave)`, async () => {
      const r = await compararComOraculo(snap());
      assert.ok(r.ok, r.detalhe);
    });
  }
});
