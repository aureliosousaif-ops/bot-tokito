'use strict'
/*
 * [DEPLOY-5] Testes isolados da preparação para Back4App Containers.
 *
 * Roda com:  node tests/deploy-back4app.test.js  (ou npm run test:deploy)
 *
 * NÃO usa token real, não faz chamadas à API de licença e não abre sessão do
 * WhatsApp. Nenhum segredo é impresso: as asserções usam apenas valores falsos.
 */

const assert = require('assert')
const http = require('http')
const path = require('path')
const { spawn } = require('child_process')

const ROOT = path.resolve(__dirname, '..')
const ambiente = require(path.join(ROOT, 'DADOS_TOKITO/sistemas/config-ambiente.js'))
const saude = require(path.join(ROOT, 'DADOS_TOKITO/sistemas/health-server.js'))
const runtime = require(path.join(ROOT, 'DADOS_TOKITO/sub/runtime.js'))

const TOKEN_FALSO = 'tokito_teste_nao_real_0000000000000000'
const resultados = []
const registrar = (nome, funcao) => resultados.push({ nome, funcao })

const requisitar = (porta, caminho, metodo = 'GET') => new Promise((resolve, reject) => {
  const req = http.request(
    { host: '127.0.0.1', port: porta, path: caminho, method: metodo },
    res => {
      let corpo = ''
      res.on('data', parte => { corpo += parte })
      res.on('end', () => resolve({ status: res.statusCode, corpo }))
    }
  )
  req.on('error', reject)
  req.end()
})

// ---------------------------------------------------------------------------
// 1. Token por ambiente (seção 1)
// ---------------------------------------------------------------------------

registrar('1.1 API_KEY_TOKITO do ambiente tem precedência sobre o placeholder', () => {
  const local = { API_KEY_TOKITO: 'TOKEN_API_TOKITO', prefix: '/', ownerName: 'Dono' }
  const efetiva = ambiente.aplicarAmbiente(local, { API_KEY_TOKITO: TOKEN_FALSO })
  assert.strictEqual(efetiva.API_KEY_TOKITO, TOKEN_FALSO)
  assert.strictEqual(efetiva.prefix, '/')
  assert.strictEqual(efetiva.ownerName, 'Dono')
  // O objeto original nunca é alterado (nada é persistido).
  assert.strictEqual(local.API_KEY_TOKITO, 'TOKEN_API_TOKITO')
})

registrar('1.2 sem variável de ambiente, a configuração local continua valendo', () => {
  const local = { API_KEY_TOKITO: 'tokito_local', prefix: '!' }
  const efetiva = ambiente.aplicarAmbiente(local, {})
  assert.strictEqual(efetiva.API_KEY_TOKITO, 'tokito_local')
})

registrar('1.3 whitelist ignora variáveis arbitrárias e valores vazios', () => {
  const efetiva = ambiente.aplicarAmbiente({ prefix: '/' }, {
    API_KEY_TOKITO: '   ',
    SENHA_DO_BANCO: 'nao-deve-copiar',
    API_URL: 'https://tokito-apis.com.br'
  })
  assert.strictEqual(efetiva.SENHA_DO_BANCO, undefined)
  assert.strictEqual(efetiva.API_KEY_TOKITO, undefined)
  assert.strictEqual(efetiva.API_URL, 'https://tokito-apis.com.br')
})

registrar('1.4 runtime.config() enxerga o token efetivo do ambiente', () => {
  const anterior = process.env.API_KEY_TOKITO
  process.env.API_KEY_TOKITO = TOKEN_FALSO
  try {
    assert.strictEqual(runtime.config().API_KEY_TOKITO, TOKEN_FALSO)
  } finally {
    if (anterior === undefined) delete process.env.API_KEY_TOKITO
    else process.env.API_KEY_TOKITO = anterior
  }
})

registrar('1.5 validação de token e mensagem de erro sem vazar valor', () => {
  assert.strictEqual(ambiente.tokenValido(TOKEN_FALSO), true)
  assert.strictEqual(ambiente.tokenValido('TOKEN_API_TOKITO'), false)
  assert.strictEqual(ambiente.tokenValido(''), false)
  const mensagem = ambiente.erroTokenAusente()
  assert.ok(mensagem.includes('API_KEY_TOKITO'))
  assert.ok(!mensagem.includes(TOKEN_FALSO))
})

registrar('1.6 detecção de produção desativa interatividade', () => {
  assert.strictEqual(ambiente.modoProducao({ NODE_ENV: 'production' }, { isTTY: true }), true)
  assert.strictEqual(ambiente.modoProducao({ TOKITO_PRODUCAO: '1' }, { isTTY: true }), true)
  assert.strictEqual(ambiente.modoProducao({}, { isTTY: false }), true)
  assert.strictEqual(ambiente.modoProducao({}, { isTTY: true }), false)
})

// ---------------------------------------------------------------------------
// 2. Servidor de health check (seção 2)
// ---------------------------------------------------------------------------

registrar('2.1 /health responde 503 antes da inicialização essencial', async () => {
  const servidor = saude.criarServidor()
  await new Promise(resolve => servidor.listen(0, '127.0.0.1', resolve))
  try {
    saude.reiniciar()
    const resposta = await requisitar(servidor.address().port, '/health')
    assert.strictEqual(resposta.status, 503)
    assert.ok(resposta.corpo.includes('starting'))
  } finally {
    await new Promise(resolve => servidor.close(resolve))
  }
})

registrar('2.2 /health e / respondem 200 somente após marcarPronto', async () => {
  const servidor = saude.criarServidor()
  await new Promise(resolve => servidor.listen(0, '127.0.0.1', resolve))
  try {
    saude.marcarPronto()
    const health = await requisitar(servidor.address().port, '/health')
    assert.strictEqual(health.status, 200)
    assert.ok(health.corpo.includes('"status":"ok"'))
    // O painel do Back4App está configurado com "/" como path do health check.
    const raiz = await requisitar(servidor.address().port, '/')
    assert.strictEqual(raiz.status, 200)
  } finally {
    await new Promise(resolve => servidor.close(resolve))
  }
})

registrar('2.3 rota inexistente e método inválido retornam 404', async () => {
  const servidor = saude.criarServidor()
  await new Promise(resolve => servidor.listen(0, '127.0.0.1', resolve))
  try {
    saude.marcarPronto()
    assert.strictEqual((await requisitar(servidor.address().port, '/outra')).status, 404)
    assert.strictEqual((await requisitar(servidor.address().port, '/health', 'POST')).status, 404)
  } finally {
    await new Promise(resolve => servidor.close(resolve))
  }
})

registrar('2.4 falha essencial volta a 503 (não declara bot saudável)', async () => {
  const servidor = saude.criarServidor()
  await new Promise(resolve => servidor.listen(0, '127.0.0.1', resolve))
  try {
    saude.marcarPronto()
    saude.marcarFalha('token_ausente')
    const resposta = await requisitar(servidor.address().port, '/health')
    assert.strictEqual(resposta.status, 503)
    assert.ok(resposta.corpo.includes('token_ausente'))
  } finally {
    await new Promise(resolve => servidor.close(resolve))
    saude.reiniciar()
  }
})

// ---------------------------------------------------------------------------
// 5. Inicialização sem token em produção (seção 5)
// ---------------------------------------------------------------------------

registrar('5.1 sem token em produção: erro claro, código 24 e zero interatividade', () => {
  const env = { ...process.env }
  delete env.API_KEY_TOKITO
  env.TOKITO_PRODUCAO = '1'
  env.NODE_ENV = 'production'
  // Porto isolado para não colidir com o health server de outro teste.
  env.PORT = '18099'

  const filho = spawn(process.execPath, [path.join(ROOT, 'DADOS_TOKITO/connect.js')], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let saida = ''
  filho.stdout.on('data', parte => { saida += parte })
  filho.stderr.on('data', parte => { saida += parte })

  return new Promise(resolve => {
    const timer = setTimeout(() => {
      filho.kill()
      resolve({ code: null, saida })
    }, 25000)
    filho.on('close', code => {
      clearTimeout(timer)
      resolve({ code, saida })
    })
  }).then(resultado => {
    assert.strictEqual(resultado.code, 24, 'sem token deve encerrar com código de erro 24')
    assert.ok(resultado.saida.includes('API_KEY_TOKITO'), 'erro deve indicar a variável ausente')
    assert.ok(!resultado.saida.includes('Cole seu Token'), 'não pode pedir token pelo terminal')
    assert.ok(!resultado.saida.includes('╰'), 'não pode exibir prompt interativo')
  })
})

// ---------------------------------------------------------------------------

async function executar() {
  let falhas = 0
  for (const item of resultados) {
    try {
      await item.funcao()
      console.log(`  ok  ${item.nome}`)
    } catch (error) {
      falhas++
      console.error(`  FAIL ${item.nome}: ${error?.message || error}`)
    }
  }
  console.log(`\n${resultados.length - falhas}/${resultados.length} testes de deploy passaram.`)
  if (falhas) process.exitCode = 1
}

executar()
