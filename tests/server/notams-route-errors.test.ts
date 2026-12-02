import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/server/kv', () => ({
  getLatestNotams: vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED redis.internal.example:6379')),
}));
vi.mock('@/lib/server/log', () => ({ log: vi.fn() }));

import { GET } from '@/app/api/notams/route';
import { log } from '@/lib/server/log';

describe('GET /api/notams when the store fails', () => {
  it('answers 500 without leaking backend error text, and logs it instead', async () => {
    const res = await GET(new NextRequest('http://localhost/api/notams'));
    const text = await res.text();

    expect(res.status).toBe(500);
    expect(text).not.toContain('ECONNREFUSED');
    expect(text).not.toContain('redis.internal.example');
    expect(JSON.parse(text).errors).toHaveLength(1);
    expect(log).toHaveBeenCalledWith(
      'error',
      'api.notams.error',
      expect.objectContaining({ message: expect.stringContaining('ECONNREFUSED') }),
    );
  });
});
