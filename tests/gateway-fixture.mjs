import { createServer } from 'node:http'
import { once } from 'node:events'
export async function fixture() {
  const received = []
  const server = createServer(async (req, res) => {
    const pieces = []
    for await (const p of req) pieces.push(p)
    const b = JSON.parse(Buffer.concat(pieces))
    received.push(b.model)
    if (
      req.url !== '/v1/chat/completions' ||
      req.headers.authorization !== 'Bearer upstream-only-secret' ||
      b.model === 'bad-auth'
    ) {
      res.writeHead(401).end()
      return
    }
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: b.model }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 8, completion_tokens: 5 },
      }),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    server,
    received,
    config: {
      url: 'http://127.0.0.1:' + server.address().port + '/v1',
      model: 'normal',
      secret: 'upstream-only-secret',
      grade: 'A',
      kind: 'chat',
      allowFiles: true,
      unitIn: 1,
      unitOut: 2,
    },
  }
}
