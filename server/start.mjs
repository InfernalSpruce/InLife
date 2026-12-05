import { createServer } from 'node:http'
import bookmarkPreview from './bookmark-preview.cjs'

const port = Number(process.env.PORT ?? 8787)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')

createServer((req, res) => {
  if (req.url?.split('?')[0] === '/api/bookmark-preview') {
    void bookmarkPreview(req, res).catch(() => {
      if (!res.headersSent) res.statusCode = 500
      res.end()
    })
    return
  }

  res.writeHead(404).end()
}).listen(port, '127.0.0.1', () => {
  console.log(`InLife bookmark API on 127.0.0.1:${port}`)
})
