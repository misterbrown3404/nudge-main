import { createApp, processReviewerResponsePolicy } from './app.mjs';
import express from 'express';
import { db } from './db.mjs';
import { startReviewerResponseWorker } from './reviewer-worker.mjs';
import { createWebPushSender, dispatchReviewerReminderOutbox } from './push-notifications.mjs';

const app = createApp();
if (process.env.SERVE_STATIC === '1') app.use(express.static('out', { extensions: ['html'] }));
const port = Number(process.env.API_PORT || 3001);
const server = app.listen(port, '127.0.0.1', () => console.log(`Nudge local server: http://127.0.0.1:${port}`));
const pushSender = createWebPushSender();
const stopReviewerWorker = startReviewerResponseWorker({
  run: async () => {
    await processReviewerResponsePolicy(db);
    const delivery = await dispatchReviewerReminderOutbox(db, pushSender);
    if (delivery.failed || delivery.exhausted) console.warn('Reviewer push delivery needs attention', { failed: delivery.failed, exhausted: delivery.exhausted });
  },
  onError: error => console.error('Reviewer-response sweep failed', { code: error?.code || 'unexpected' }),
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  stopReviewerWorker();
  server.close(async () => { await db.end(); process.exit(0); });
});
