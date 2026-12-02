'use strict'
/*
 * [DEPLOY-2] Servidor HTTP mínimo para health check do Back4App Containers.
 *
 * O bot é um cliente WhatsApp e não possui interface web. O Back4App, porém,
 * só libera o deploy quando alguma porta responde HTTP (configurada em "/" no
 * painel). Este módulo expõe GET /health e GET / sem substituir nem interferir
 * na conexão WhatsApp: é um http.createServer independente, sem sockets extras.
 *
 * Estado:
 *   - 503 enquanto a inicialização essencial (token/licença) não terminou;
 *   - 200 somente após marcarPronto(), chamado pelo connect.js;
 *   - 503 novamente se o processo do bot cair (marcarFalha()).
 *
 * Nunca imprime token nem qualquer dado de configuração.
 */

const http = require('node:http')

let estado = { pronto: false, motivo: 'inicializando' }
let servidor = null

const definir = (pronto, motivo = '') => {
  estado = { pronto: Boolean(pronto), motivo: String(motivo || '').slice(0, 160) }
}

const marcarPronto = () => definir(true, 'ok')
const marcarFalha = motivo => definir(false, motivo || 'falha na inicializacao')
const reiniciar = () => definir(false, 'inicializando')
const situacao = () => ({ ...estado })

const criarServidor = () => http.createServer((req, res) => {
  let caminho = '/'
  try {
    caminho = new URL(req.url || '/', 'http://localhost').pathname
  } catch {
    caminho = '/'
  }

  const json = (codigo, corpo) => {
    res.writeHead(codigo, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    })
    res.end(JSON.stringify(corpo))
  }

  if (req.method !== 'GET' || (caminho !== '/health' && caminho !== '/')) {
    json(404, { status: 'not_found' })
    return
  }

  if (!estado.pronto) {
    json(503, { status: 'starting', reason: estado.motivo })
    return
  }

  json(200, { status: 'ok', service: 'tokito-v10' })
})

// Porta: process.env.PORT no container; 8080 como padrão para desenvolvimento.
const start = (porta = Number(process.env.PORT) || 8080) => {
  if (servidor) return servidor
  servidor = criarServidor()
  // [DEPLOY-2] Não derrubar o bot se a porta já estiver ocupada no dev.
  servidor.on('error', erro => {
    console.error('[ DEPLOY-2 ] Health server indisponível na porta ' + porta + ': ' + (erro?.code || 'erro'))
  })
  servidor.listen(porta, () => {
    // unref evita que o health server sozinho mantenha o processo vivo quando
    // o supervisor decidir encerrar após uma falha definitiva.
    servidor?.unref?.()
  })
  return servidor
}

const stop = () => {
  if (!servidor) return
  const atual = servidor
  servidor = null
  try { atual.close() } catch {}
}

module.exports = {
  start,
  stop,
  criarServidor,
  definir,
  marcarPronto,
  marcarFalha,
  reiniciar,
  situacao
}
