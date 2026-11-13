/**
 * Mini-servidor com o contrato do lado do terminal da fila /sipagPayment
 * (mesmo comportamento do sipag-sim.js para estas rotas): login JWT falso,
 * refresh, pending/sent/result/get com 409 em transição inválida.
 */
import http from 'http';
import type { AddressInfo } from 'net';

export interface FakeOrder {
  id: string;
  terminalId: string;
  amountCents: number;
  transactionType: string;
  installmentType: string;
  installmentCount?: number;
  operation: string;
  status: string;
  cancelRequested: boolean;
  createdAt: string;
  result?: Record<string, unknown>;
  terminalModel?: string;
}

export function startFakeApi() {
  const orders = new Map<string, FakeOrder>();
  let tokenSeq = 0;
  const validTokens = new Set<string>();
  const log: string[] = [];

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const send = (status: number, data: unknown) => {
        log.push(`${req.method} ${url.pathname} ${status}`);
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(data));
      };
      const json = body ? JSON.parse(body) : {};
      const issue = () => {
        const token = `t${++tokenSeq}`;
        validTokens.add(token);
        return { token, refreshToken: `r${tokenSeq}`, user: { customerId: 'c1' } };
      };

      if (req.method === 'POST' && url.pathname === '/users/sessions') {
        return json.email && json.password ? send(200, issue()) : send(401, { message: 'invalid' });
      }
      if (req.method === 'POST' && url.pathname === '/users/sessions/refreshToken') {
        return send(200, issue());
      }
      const token = (req.headers.authorization ?? '').replace('Bearer ', '');
      if (!validTokens.has(token)) return send(401, { message: 'token inválido' });

      if (req.method === 'GET' && url.pathname === '/sipagPayment/pending') {
        const tid = url.searchParams.get('terminalId');
        return send(
          200,
          [...orders.values()].filter(o => o.status === 'pending' && o.terminalId === tid),
        );
      }
      const m = url.pathname.match(/^\/sipagPayment\/([^/]+)(?:\/(sent|result))?$/);
      if (m) {
        const o = orders.get(m[1]);
        if (!o) return send(404, { message: 'not found' });
        if (req.method === 'GET' && !m[2]) return send(200, o);
        if (req.method === 'PATCH' && m[2] === 'sent') {
          if (o.status !== 'pending') return send(409, { message: 'not pending' });
          o.status = 'sent_to_terminal';
          o.terminalModel = json.terminalModel;
          return send(200, o);
        }
        if (req.method === 'PATCH' && m[2] === 'result') {
          if (!['pending', 'sent_to_terminal'].includes(o.status)) return send(409, { message: 'final' });
          if (!['approved', 'declined', 'canceled', 'error'].includes(json.status)) {
            return send(400, { statusCode: 400, message: 'status inválido' });
          }
          if (json.installmentCount !== undefined && json.installmentCount < 1) {
            return send(400, { statusCode: 400, message: 'installmentCount' });
          }
          o.status = json.status;
          o.result = json;
          return send(200, o);
        }
      }
      return send(404, { message: 'rota' });
    });
  });

  return new Promise<{
    url: string;
    orders: Map<string, FakeOrder>;
    log: string[];
    expireAllTokens: () => void;
    add: (o: Partial<FakeOrder> & { id: string }) => void;
    close: () => Promise<void>;
  }>(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${port}`,
        orders,
        log,
        expireAllTokens: () => validTokens.clear(),
        add: o =>
          orders.set(o.id, {
            terminalId: 'CAIXA01',
            amountCents: 1000,
            transactionType: 'DEBIT',
            installmentType: 'NONE',
            operation: 'payment',
            status: 'pending',
            cancelRequested: false,
            createdAt: new Date().toISOString(),
            ...o,
          }),
        close: () => new Promise(r => server.close(() => r())),
      });
    });
  });
}
