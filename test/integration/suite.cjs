const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vscode = require('vscode');

const eventually = async (check, what) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.fail(`timed out: ${what}`);
};

exports.run = async () => {
  const id = `${require('../../package.json').publisher}.next-route-explorer`;
  const { projects } = await vscode.extensions.getExtension(id).activate();
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  await vscode.commands.executeCommand('routeExplorer.routes.focus');

  const labels = async () => (await projects())[0].entries.map((entry) => entry.label);
  const [project] = await projects();
  await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, 'package.json')));
  assert.equal(project.defaultUrl, 'http://localhost:3123');
  assert.deepEqual((await labels()).sort(), [
    '/', '/', '/', '/blog/[slug]', '/login', '/photo/[id]', 'DELETE /api/users/[id]', 'GET /api/health', 'GET /api/users',
    'POST /api/users', 'createPost', 'deletePost', 'like', 'src/proxy.ts',
  ].sort());

  // The tree follows files as they are added, edited and removed, including whole folders.
  const folder = path.join(root, 'src/app/api/orders');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'route.ts'), 'export function GET() {}');
  await eventually(async () => (await labels()).includes('GET /api/orders'), 'new route appears');
  fs.writeFileSync(path.join(folder, 'route.ts'), 'export function PUT() {}');
  await eventually(async () => (await labels()).includes('PUT /api/orders'), 'edited route updates');
  assert.ok(!(await labels()).includes('GET /api/orders'));
  fs.rmSync(folder, { recursive: true });
  await eventually(async () => !(await labels()).includes('PUT /api/orders'), 'deleted folder disappears');

  // The button opens the panel, and the panel sends a GET without another click.
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.setHeader('content-type', 'application/json');
    response.end('{"ok":true}');
  });
  await once(server.listen(0), 'listening');
  const local = { ...project, defaultUrl: `http://localhost:${server.address().port}` };
  const send = (label) => vscode.commands.executeCommand('routeExplorer.sendRequest', {
    type: 'entry', project: local, entry: project.entries.find((entry) => entry.label === label),
  });
  await send('GET /api/health');
  await eventually(() => requests.length === 1, 'GET is sent');
  // Anything that can change data waits for the Send button.
  await send('POST /api/users');
  await send('DELETE /api/users/[id]');
  await send('GET /api/users');
  await eventually(() => requests.length === 2, 'second GET is sent');
  assert.deepEqual(requests, ['GET /api/health', 'GET /api/users']);
  server.close();

  // Jumping lands on the function, beside the panel rather than over the reply.
  await vscode.commands.executeCommand('workbench.action.focusSecondEditorGroup');
  await vscode.commands.executeCommand('routeExplorer.open', project.entries.find((entry) => entry.label === 'POST /api/users'));
  const { document, selection, viewColumn } = vscode.window.activeTextEditor;
  assert.match(document.lineAt(selection.active.line).text.slice(selection.active.character), /^POST\(/);
  assert.equal(viewColumn, vscode.ViewColumn.One);
  console.log('integration suite passed');
};
