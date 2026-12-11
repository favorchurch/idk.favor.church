import { describe, expect, it, vi } from 'vitest';
import { createRockFamilyCampus } from '../src/adapters/rock/family-campus.js';

describe('Rock family campus', () => {
  it('takes the primary family campus and asks Rock only for its code', async () => {
    const transport = vi.fn((url: string) => {
      const request = new URL(url);
      if (request.pathname.endsWith('/People')) {
        expect(request.searchParams.get('$select')).toBe('Id,PrimaryCampusId');
        return Promise.resolve(Response.json([{ Id: 31, PrimaryCampusId: 43 }]));
      }
      expect(request.searchParams.get('$filter')).toBe('Id eq 43');
      return Promise.resolve(Response.json([{ Id: 43, ShortCode: 'bne' }]));
    });
    const campus = createRockFamilyCampus({ apiUrl: 'https://rock.example.test/api', apiKey: 'fake', transport });
    expect(await campus('31')).toBe('BNE');
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('distinguishes no family campus from a failed or mismatched Rock response', async () => {
    const transport = vi.fn()
      .mockResolvedValueOnce(Response.json([{ Id: 31, PrimaryCampusId: null }]))
      .mockResolvedValueOnce(Response.json([{ Id: 31, PrimaryCampusId: 43 }]))
      .mockResolvedValueOnce(Response.json([{ Id: 44, ShortCode: 'MNL' }]));
    const campus = createRockFamilyCampus({ apiUrl: 'https://rock.example.test/api', apiKey: 'fake', transport });
    expect(await campus('31')).toBeNull();
    await expect(campus('31')).rejects.toThrow('Rock campus unavailable');
  });
});
