const categories = new Set(['coding', 'gym', 'learning']);

export function validatePlanDraft(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.milestones)) return null;
  if (value.milestones.length < 3 || value.milestones.length > 8) return null;
  const milestones = value.milestones.map(item => typeof item === 'string' ? item.trim() : '');
  if (milestones.some(title => title.length < 3 || title.length > 120)) return null;
  if (new Set(milestones.map(title => title.toLocaleLowerCase())).size !== milestones.length) return null;
  return { milestones };
}

export async function generatePlanDraft({ goal, category, firstAction = '', fetchImpl = fetch, env = process.env, onRequest = async () => {} }) {
  if (typeof goal !== 'string' || goal.trim().length < 3 || goal.trim().length > 180) {
    throw Object.assign(new Error('Name the goal in 3–180 characters.'), { status: 400 });
  }
  if (!categories.has(category)) throw Object.assign(new Error('Choose a supported goal category.'), { status: 400 });
  if (typeof firstAction !== 'string' || firstAction.length > 280) {
    throw Object.assign(new Error('Keep the first action within 280 characters.'), { status: 400 });
  }
  if (!env.OPENAI_API_KEY) throw Object.assign(new Error('AI planning is not configured on this server yet. You can still create your goal and add milestones yourself.'), { status: 503 });
  await onRequest();

  let response;
  try {
    response = await fetchImpl('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        model: env.OPENAI_PLAN_MODEL || 'gpt-6-luna',
        store: false,
        max_output_tokens: 900,
        instructions: 'Create a practical, beginner-friendly accountability roadmap. Return 3 to 8 short, observable milestones in order. Make the first one easy to start. Do not promise outcomes, prescribe penalties, or claim that milestones are verified. Return only data matching the supplied schema.',
        input: `Category: ${category}\nGoal: ${goal.trim()}\nFirst action the member suggested: ${firstAction.trim() || 'none'}`,
        text: { format: { type: 'json_schema', name: 'nudge_goal_plan', strict: true, schema: {
          type: 'object', additionalProperties: false, required: ['milestones'], properties: {
            milestones: { type: 'array', minItems: 3, maxItems: 8, items: { type: 'string' } },
          },
        } } },
      }),
    });
  } catch {
    throw Object.assign(new Error('The planning service did not respond. Try again or add milestones yourself.'), { status: 503 });
  }
  if (!response.ok) {
    const providerError = await response.json().catch(() => null);
    const code = providerError?.error?.code;
    if (response.status === 429 && ['insufficient_quota', 'credit_balance_exhausted'].includes(code)) {
      throw Object.assign(new Error('AI planning has no available API credit right now. Check the OpenAI API project billing, or create your goal and add milestones yourself.'), { status: 503 });
    }
    if (response.status === 429) {
      throw Object.assign(new Error('The AI planning provider is rate-limiting requests. Try again shortly or create your goal and add milestones yourself.'), { status: 503 });
    }
    if (response.status === 401 || response.status === 403) {
      throw Object.assign(new Error('The AI planning credentials were rejected. Check the server key and project access.'), { status: 503 });
    }
    if (response.status === 400 || response.status === 404) {
      throw Object.assign(new Error('The configured AI model could not be used. Check OPENAI_PLAN_MODEL.'), { status: 503 });
    }
    throw Object.assign(new Error('The planning service is temporarily unavailable. Try again or add milestones yourself.'), { status: 503 });
  }
  const payload = await response.json().catch(() => null);
  const output = payload?.output?.flatMap(item => item.content || []).find(item => item.type === 'output_text')?.text;
  let parsed;
  try { parsed = JSON.parse(output); } catch { parsed = null; }
  const plan = validatePlanDraft(parsed);
  if (!plan) throw Object.assign(new Error('The planning service returned an unusable draft. Try again or add milestones yourself.'), { status: 503 });
  return plan;
}
