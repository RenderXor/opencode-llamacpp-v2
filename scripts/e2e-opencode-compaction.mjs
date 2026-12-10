// Real OpenCode host with a loopback llama.cpp HTTP fixture; no model downloads.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { OpenCode } from '@opencode/client';
import { LlamacppRouter } from '../rpc.js';

const pluginURL = new URL('../', import.meta.url).href;
const root = await mkdtemp(join(tmpdir(), 'llamacpp-compaction-'));
const captures = [];
let inputTokens;
let strata = false;

const router = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/health' && strata) {
    return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      service: 'strata', model: 'switchable', family: 'qwen4',
    }));
  }
  if (url.pathname === '/v1/models' && strata) {
    return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      data: ['switchable', 'effort-only'].map(id => ({
        id, status: { value: 'loaded' }, context_length: 32000, limit: { output: 28000 },
      })),
    }));
  }
  if (url.pathname === '/models') {
    return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      data: ['switchable', 'effort-only'].map(id => ({
        id, status: { value: 'loaded', args: ['--ctx-size', '32000'] },
      })),
    }));
  }
  if (url.pathname === '/props') {
    const model = url.searchParams.get('model');
    const effort = model === 'effort-only';
    const props = !model ? (strata ? { build_info: 'Strata 0.1.77', models_autoload: true } : { role: 'router' }) : {
      chat_template: effort ? "{% if reasoning_effort == 'low' %}<ifm|think_faster>{% endif %}"
        : '{% if enable_thinking is false %}<think></think>{% endif %}',
      chat_template_caps: { supports_reasoning_effort: effort, reasoning_effort_levels: effort ? ['high', 'low'] : [] },
    };
    return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(props));
  }
  if (url.pathname !== '/v1/chat/completions') return res.writeHead(404).end();

  let text = '';
  for await (const chunk of req) text += chunk;
  const body = JSON.parse(text);
  const summary = JSON.stringify(body.messages.at(-1)).includes('<template>');
  const index = captures.push({ summary, body });
  const promptTokens = summary ? 1000 : inputTokens;
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const send = data => res.write(`data: ${JSON.stringify({
    id: `c-${index}`, object: 'chat.completion.chunk', created: 1, model: body.model, ...data,
  })}\n\n`);
  const content = summary ? '## Objective\nKeep the test going.' : `Answer ${index}. `.repeat(30);
  send({ choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] });
  send({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
  send({ choices: [], usage: { prompt_tokens: promptTokens, completion_tokens: 80, total_tokens: promptTokens + 80 } });
  res.end('data: [DONE]\n\n');
});

async function until(description, check) {
  const deadline = Date.now() + 20000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) { lastError = error; }
    await delay(120);
  }
  throw new Error(`Timed out: ${description}`, { cause: lastError });
}

async function run(routerURL, background, strataMode = false) {
  strata = strataMode;
  const project = await mkdtemp(join(root, 'project-'));
  await writeFile(join(project, 'opencode.json'), JSON.stringify({
    plugins: [{ package: pluginURL, options: { maxOutputTokens: 4096 } }],
    compaction: { buffer: 4000, keep: { tokens: 100 }, background },
  }));
  const password = 'loopback-test-only';
  const server = spawn(process.env.OPENCODE_EXE || 'opencode', [
    '--log-level', 'warn', 'serve', '--hostname', '127.0.0.1', '--port', '0',
  ], {
    cwd: project,
    env: {
      ...process.env,
      XDG_CONFIG_HOME: join(project, 'config'), XDG_DATA_HOME: join(project, 'data'),
      XDG_STATE_HOME: join(project, 'state'), XDG_CACHE_HOME: join(project, 'cache'),
      OPENCODE_CONFIG_CONTENT: '', OPENCODE_SERVER_PASSWORD: password, OPENCODE_DISABLE_MODELS_FETCH: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  let launchError;
  server.on('error', error => { launchError = error; });
  server.stdout.on('data', data => { output += data; });
  server.stderr.on('data', data => { output += data; });
  try {
    const baseUrl = await until('OpenCode server', () => {
      if (launchError) throw launchError;
      return output.match(/server listening on (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
    });
    const client = OpenCode.make({
      baseUrl, headers: { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}` },
    });
    const location = { directory: project };
    const rpc = client.rpc(LlamacppRouter);
    const options = { location };
    const getOptions = () => rpc.getOptions({}, options);
    const refreshDescription = async () => (await client.command.list({ location })).data
      .find(command => command.name === 'llamacpp-refresh')?.description;
    assert.equal((await until('options RPC', getOptions)).effective.compaction.reasoning, true);
    assert.match(await refreshDescription(), /^Refresh models/);
    await client.integration.connect.key({ integrationID: 'llama.cpp', key: 'test-key', location, answer: { baseURL: routerURL } });
    await until('llama.cpp catalog', async () => (await getOptions()).samplingModels.length === 2);

    const model = id => ({ providerID: 'llama.cpp', id, variant: 'high' });
    const { id: sessionID } = await client.session.create({ title: 'Loopback compact', model: model('switchable'), location });
    const wait = () => client.experimental.session.wait({ sessionID }, { signal: AbortSignal.timeout(15000) });
    let turns = 0;
    const prompt = async tokens => {
      inputTokens = tokens;
      await client.session.prompt({ sessionID, text: `Fixture turn ${++turns}. ` + 'text '.repeat(350) });
      await wait();
    };
    const summaryAfter = start => until('summary HTTP request', () => captures.slice(start).find(item => item.summary));
    const compact = async () => {
      const start = captures.length;
      await client.session.compact({ sessionID });
      await wait();
      return (await summaryAfter(start)).body;
    };

    await prompt(13000);
    await prompt(15000);
    if (!background && !strata) assert.equal((await compact()).chat_template_kwargs.enable_thinking, true);
    await rpc.applyOptions({ operation: 'patch', path: 'compaction.reasoning', value: false }, options);
    await rpc.applyOptions({ operation: 'patch', path: 'language', value: 'es' }, options);
    assert.equal((await getOptions()).effective.language, 'es');
    assert.match(await refreshDescription(), /^Actualizar modelos/);
    await assert.rejects(() => rpc.applyOptions({ operation: 'patch', path: 'language', value: 'fr' }, options),
      error => error.data?.key === 'invalidOption' && /no válido/.test(error.message));

    const start = captures.length;
    await prompt(19000);
    // At 23.5k the window is below the 28k foreground threshold.
    await prompt(background ? 23500 : 29000);
    if (!background) await prompt(29500);
    const { body } = await summaryAfter(start);
    assert.equal(body.model, 'switchable');
    assert.equal(body.reasoning_effort, 'none');
    if (!strata) {
      assert.equal(body.chat_template_kwargs.enable_thinking, false);
      assert.ok(captures.slice(start).some(item => !item.summary && item.body.chat_template_kwargs?.enable_thinking === true));
    } else {
      assert.ok(captures.slice(start).some(item => !item.summary && item.body.model === 'switchable' && item.body.reasoning_effort === 'high'));
    }
    console.log(background ? 'Background compaction checked' : 'Automatic compaction checked');

    if (!background && !strata) {
      await client.session.switchModel({ sessionID, model: model('effort-only') });
      await prompt(13000);
      await prompt(15000);
      const request = await compact();
      assert.equal(request.model, 'effort-only');
      assert.equal(request.reasoning_effort, 'low');
      assert.deepEqual((await client.session.get({ sessionID })).model, model('effort-only'));
      console.log('Manual compaction and unchanged selected variant checked');
    }
    if (strata) {
      assert.equal((await getOptions()).samplingModels.find(entry => entry.id === 'switchable')?.name, 'switchable (strata)');
      const patchStrata = value => rpc.applyOptions({ operation: 'patch', path: 'strataEnabled', value }, options);
      const disabled = await patchStrata(false);
      assert.equal(disabled.snapshot.effective.strataEnabled, false);
      assert.deepEqual(disabled.snapshot.samplingModels, []);
      const enabled = await patchStrata(true);
      assert.equal(enabled.snapshot.effective.strataEnabled, true);
      assert.equal(enabled.snapshot.samplingModels.length, 2);
      console.log('Strata labels and compatibility toggle checked');
    }
  } catch (error) {
    console.error(output.trim());
    throw error;
  } finally {
    if (server.pid && server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit');
      server.kill();
      await exited;
    }
  }
}

try {
  const listening = once(router, 'listening');
  router.listen(0, '127.0.0.1');
  await listening;
  const routerURL = `http://127.0.0.1:${router.address().port}`;
  await run(routerURL, false);
  await run(routerURL, true);
  await run(routerURL, false, true);
} finally {
  router.close();
  await rm(root, { recursive: true, force: true });
}
