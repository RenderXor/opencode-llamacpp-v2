import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root=dirname(dirname(fileURLToPath(import.meta.url)));

test('RPC de opciones con esquemas estrictos', async () => {
  const source=await readFile(join(root,'rpc.js'),'utf8');
  const altered=source.replace("from '@opencode/plugin/rpc'", "from './test/mock-rpc-define.js'");
  assert.notEqual(source,altered,'rpc.js must import the RPC module');
  assert.match(altered,/mock-rpc-define\.js/,'source must import the RPC define mock');
  const tmp=join(root,`__mock_rpc_${process.pid}.mjs`);
  await writeFile(tmp,altered);
  try {
    const mod=await import(pathToFileURL(tmp).href);
    const router=mod.LlamacppRouter;
    assert.equal(router.id,'opencode-llamacpp-v2');
    assert.deepEqual(Object.keys(router.methods).sort(),['applyOptions','getOptions','getSamplingRecommendations','resetOptions','updateOptions']);

    assert.equal(router.methods.getOptions.input.additionalProperties,false);
    assert.deepEqual(router.methods.getOptions.output.required,['config','overrides','effective','defaults']);
    assert.equal(router.methods.getOptions.output.properties.effective.additionalProperties,false);
    assert.equal(router.methods.getOptions.output.properties.overrides.additionalProperties,false);

    assert.deepEqual(router.methods.updateOptions.input.required,['options']);
    assert.equal(router.methods.updateOptions.input.additionalProperties,false);
    assert.equal(router.methods.updateOptions.input.properties.options.additionalProperties,false);
    assert.deepEqual(
      router.methods.updateOptions.input.properties.options.required,
      ['maxOutputTokens','fallbackContext','refreshIntervalSeconds','reasoning'],
    );

    assert.equal(router.methods.resetOptions.input.additionalProperties,false);
    assert.deepEqual(router.methods.resetOptions.output.required,['config','overrides','effective','defaults']);
    const apply = router.methods.applyOptions;
    const validate = apply.input['~standard']?.validate;
    assert.equal(typeof validate, 'function', 'el validador debe recibir el objeto original');
    const reset = { operation: 'reset' };
    const patch = { operation: 'patch', path: 'reasoning.budgets', key: 'low', value: null };
    assert.deepEqual(validate(reset), { value: reset });
    assert.deepEqual(validate(patch), { value: patch });
    for (const invalid of [
      { ...reset, typo: true },
      { ...patch, typo: true },
      { ...reset, path: 'fallbackContext' },
      { operation: 'patch', path: 'fallbackContext' },
      [],
    ]) assert.ok(validate(invalid).issues?.length, JSON.stringify(invalid));
    assert.deepEqual(apply.output.properties.application.enum, ['applied', 'pending']);
    assert.deepEqual(apply.output.properties.snapshot, router.methods.getOptions.output);
  } finally {
    await unlink(tmp).catch(()=>{});
  }
});
