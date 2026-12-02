'use strict'
/*
 * [DEPLOY-1] Configuração efetiva — variáveis de ambiente + arquivo local.
 *
 * O Tokito sempre teve a configuração em DADOS_TOKITO/INFO_DADOS/config-all.json.
 * Em hospedagem (Back4App Containers) o arquivo publicado não pode conter o
 * token: ele é um segredo pessoal. Este módulo aplica um "overlay" somente em
 * memória com as variáveis de ambiente, sem jamais gravá-las em disco.
 *
 * Regras:
 *   - O valor do ambiente, quando presente, tem precedência sobre o placeholder
 *     do arquivo. Quando ausente, o valor local continua valendo (compatibilidade
 *     com a execução no Windows).
 *   - Nenhuma função aqui imprime valores. Mensagens de erro nunca incluem o token.
 *   - A lista é explícita (whitelist): variáveis arbitrárias do ambiente não são
 *     copiadas para a configuração do bot.
 */

// Chaves de credenciais/URL que podem ser fornecidas pelo ambiente.
const CHAVES_CONFIG = [
  'API_KEY_TOKITO',
  'API_URL',
  'TOKEN_SALA',
  'TOKEN_LIKE_FF',
  'MP_TOKEN'
]

const limpo = valor => {
  if (valor === undefined || valor === null) return undefined
  const texto = String(valor).trim()
  return texto || undefined
}

const tokenValido = token => /^tokito_/i.test(String(token || '').trim())

const tokenDeAmbiente = (env = process.env) => limpo(env.API_KEY_TOKITO)

// [DEPLOY-1] Cópia rasa e sem efeito colateral: nunca altera o objeto recebido.
const aplicarAmbiente = (config = {}, env = process.env) => {
  const efetiva = { ...(config && typeof config === 'object' ? config : {}) }
  for (const chave of CHAVES_CONFIG) {
    const valor = limpo(env[chave])
    if (valor !== undefined) efetiva[chave] = valor
  }
  return efetiva
}

/*
 * [DEPLOY-1/2] Detecção de produção.
 * Um terminal local do Windows tem stdin.isTTY === true. Um container não tem.
 * TOKITO_PRODUCAO=1 / NODE_ENV=production forçam o modo não interativo mesmo
 * quando há TTY (útil em CI e em testes automatizados).
 */
const modoProducao = (env = process.env, stdin = process.stdin) =>
  env.NODE_ENV === 'production' ||
  env.TOKITO_PRODUCAO === '1' ||
  env.BACK4APP === '1' ||
  stdin?.isTTY !== true

const erroTokenAusente = () =>
  'Token Tokito não encontrado ou inválido. Defina a variável de ambiente ' +
  'API_KEY_TOKITO (valor iniciado com tokito_) no painel de hospedagem, ' +
  'ou configure API_KEY_TOKITO em DADOS_TOKITO/INFO_DADOS/config-all.json ' +
  'para uso local. O bot não pode pedir o token pelo terminal em produção.'

module.exports = {
  CHAVES_CONFIG,
  aplicarAmbiente,
  tokenValido,
  tokenDeAmbiente,
  modoProducao,
  erroTokenAusente
}
