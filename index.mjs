import express from 'express';
import { createApp } from './server/app.mjs';

// Vercel runs this Express app as a request-scoped function. The local server
// entrypoint remains server/index.mjs and starts the periodic worker there.
export default createApp(express());
