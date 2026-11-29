import { handleApiRequest } from '../server/index.js';

/**
 * Vercel Serverless Function Catch-All Entrypoint (`/api/*`).
 * Routes all REST API, Private Slip, Telegram Bot Webhook, and Cron requests
 * through the unified CE Money Tracker Pro backend handler.
 */
export default async function handler(req, res) {
  return handleApiRequest(req, res);
}
