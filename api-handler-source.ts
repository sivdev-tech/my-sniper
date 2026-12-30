import type { Request, Response } from 'express';
import { createApp } from './server';

const app = createApp();
export default async function handler(req: Request, res: Response) {
  try {
    (await app)(req, res);
  } catch {
    res.status(500).json({ error: 'API initialization failed.' });
  }
}
