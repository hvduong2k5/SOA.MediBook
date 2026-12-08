import { createServer, Server } from 'node:http';

export async function startInternalAccountStub(accounts: Record<string, string>): Promise<{ server: Server; baseUrl: string }> {
  const server = createServer((request, response) => {
    const match = new URL(request.url ?? '/', 'http://localhost').pathname.match(/\/(patients|doctors)\/([^/]+)\/account$/);
    const accountId = match ? accounts[decodeURIComponent(match[2])] : undefined;
    if (!accountId) {
      response.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ statusCode: 404 }));
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: { userId: accountId } }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('account_stub_failed_to_bind');
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}
