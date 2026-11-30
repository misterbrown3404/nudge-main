import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlanDraft, validatePlanDraft } from '../planning.mjs';

describe('goal planning drafts', () => {
  it('accepts only a small, distinct, bounded list of milestone titles', () => {
    assert.deepEqual(validatePlanDraft({ milestones: ['Build a tiny feature', 'Write a test', 'Share the result'] }), {
      milestones: ['Build a tiny feature', 'Write a test', 'Share the result'],
    });
    assert.equal(validatePlanDraft({ milestones: ['Same', 'same', 'Again'] }), null);
    assert.equal(validatePlanDraft({ milestones: ['One', 'Two'] }), null);
    assert.equal(validatePlanDraft({ milestones: ['Valid', 'Valid title', 'x'.repeat(121)] }), null);
  });

  it('does not call a provider when the server key is absent', async () => {
    let called = false;
    await assert.rejects(
      generatePlanDraft({ goal: 'Learn TypeScript', category: 'coding', env: {}, fetchImpl: async () => { called = true; } }),
      { status: 503 },
    );
    assert.equal(called, false);
  });

  it('uses the Responses API with no stored conversation and validates returned JSON', async () => {
    let request;
    const result = await generatePlanDraft({
      goal: 'Learn TypeScript', category: 'coding', firstAction: 'Read a short lesson',
      env: { OPENAI_API_KEY: 'test-secret', OPENAI_PLAN_MODEL: 'test-model' },
      fetchImpl: async (url, init) => {
        request = { url, init };
        return { ok: true, json: async () => ({ output: [{ content: [{ type: 'output_text', text: JSON.stringify({ milestones: ['Read types', 'Write a small function', 'Review the result'] }) }] }] }) };
      },
    });
    assert.equal(result.milestones.length, 3);
    assert.equal(request.url, 'https://api.openai.com/v1/responses');
    assert.equal(request.init.headers.authorization, 'Bearer test-secret');
    const body = JSON.parse(request.init.body);
    assert.equal(body.store, false);
    assert.equal(body.model, 'test-model');
    assert.equal(body.text.format.type, 'json_schema');
  });

  it('rejects unusable and provider-error output without leaking provider details', async () => {
    await assert.rejects(generatePlanDraft({ goal: 'Learn TypeScript', category: 'coding', env: { OPENAI_API_KEY: 'test' }, fetchImpl: async () => ({ ok: false, json: async () => ({ error: 'secret details' }) }) }), { status: 503, message: /temporarily unavailable/ });
    await assert.rejects(generatePlanDraft({ goal: 'Learn TypeScript', category: 'coding', env: { OPENAI_API_KEY: 'test' }, fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({ error: { code: 'credit_balance_exhausted', message: 'do not expose this' } }) }) }), { status: 503, message: /no available API credit/ });
    await assert.rejects(generatePlanDraft({ goal: 'Learn TypeScript', category: 'coding', env: { OPENAI_API_KEY: 'test' }, fetchImpl: async () => ({ ok: true, json: async () => ({ output: [{ content: [{ type: 'output_text', text: '{bad json}' }] }] }) }) }), { status: 503, message: /unusable draft/ });
  });
});
