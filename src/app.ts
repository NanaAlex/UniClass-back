import express, { Request, Response, NextFunction } from 'express';
import cors           from 'cors';
import dotenv         from 'dotenv';
import rotasAuto      from './routes/authRoutes';
import rotasProfessor from './routes/professorRoutes';
import rotasAdmin     from './routes/adminRoutes';
import { saude }      from './controllers/saudeController';

dotenv.config();

const aplicacao = express();

// CORS_ORIGINS: lista de origens permitidas, separadas por vírgula
// (ex.: https://uniclass.vercel.app). Sem a variável, libera qualquer origem,
// como no desenvolvimento local.
const origensPermitidas = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((origem) => origem.trim().replace(/\/+$/, ''))
  .filter(Boolean);

aplicacao.use(cors(origensPermitidas.length ? { origin: origensPermitidas } : undefined));
aplicacao.use(express.json());

// -- Rotas
aplicacao.get('/', (req, resp) => {
  resp.json({ message: 'API está rodando' });
});

// Saúde real das dependências críticas: banco e motor Prolog (RN-72, CA-199)
aplicacao.get('/api/saude', saude);

aplicacao.use('/auth', rotasAuto);
aplicacao.use('/professor', rotasProfessor);
aplicacao.use('/admin', rotasAdmin);

// Rota inexistente: responde em JSON, no mesmo formato dos outros erros
aplicacao.use((req: Request, resposta: Response) => {
  resposta.status(404).json({ error: 'Rota não encontrada' });
});

// Erros não tratados (inclusive JSON mal formado no corpo): sem stack trace na resposta
aplicacao.use((erro: any, req: Request, resposta: Response, proximo: NextFunction) => {
  if (erro?.type === 'entity.parse.failed') {
    return resposta.status(400).json({ error: 'Corpo da requisição inválido: envie um JSON válido' });
  }
  if (erro?.type === 'entity.too.large') {
    return resposta.status(413).json({ error: 'Corpo da requisição muito grande' });
  }
  console.error('Erro não tratado:', erro);
  return resposta.status(500).json({ error: 'Erro interno do servidor' });
});

// Exporta o app para o server.ts ligar a porta e para os testes usarem
export default aplicacao;