import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  deleteGame,
  fetchCurrentUser,
  fetchGameDetail,
  fetchGames,
  isAbortError,
  loginUser,
  logoutUser,
  persistGameAnalysis,
  registerUser,
  saveManualGame,
  setUnauthorizedHandler,
  syncChessComGames,
} from './api';

afterEach(() => {
  setUnauthorizedHandler(null);
  vi.unstubAllGlobals();
});

describe('api client', () => {
  it('fetchGames builds query params, omits "all", and returns paginated shape', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          games: [{ id: 1, white_player: 'Alice', black_player: 'Bob' }],
          nextCursor: 'cursor-123',
          hasMore: true,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchGames({
      search: 'Alice',
      source: 'all',
      analyzed: 'true',
      cursor: 'cursor-000',
      limit: 25,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/games?search=Alice&analyzed=true&cursor=cursor-000&limit=25');
    expect(init.credentials).toBe('include');
    expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined();
    expect(res).toEqual({
      games: [{ id: 1, white_player: 'Alice', black_player: 'Bob' }],
      nextCursor: 'cursor-123',
      hasMore: true,
    });
  });

  it('fetchGames defaults nextCursor to null and hasMore to false when missing', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ games: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchGames({ source: 'chesscom', analyzed: 'all' });

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/games?source=chesscom');
    expect(res).toEqual({ games: [], nextCursor: null, hasMore: false });
  });

  it('forwards AbortSignal in fetchGames and persistGameAnalysis', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify({ games: [], game: {}, analyses: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const gamesController = new AbortController();
    await fetchGames({ signal: gamesController.signal });

    const analysisController = new AbortController();
    await persistGameAnalysis(
      42,
      { whiteAccuracy: 90, blackAccuracy: 85, moves: [] },
      analysisController.signal
    );

    const [, gamesInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    const [analysisUrl, analysisInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(gamesInit.signal).toBe(gamesController.signal);
    expect(analysisUrl).toBe('/api/games/42/analysis');
    expect(analysisInit.signal).toBe(analysisController.signal);
  });

  it('surfaces server error message as ApiError with status and falls back when body is invalid JSON', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Rate limit exceeded' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response('<html>502 Bad Gateway</html>', {
          status: 502,
          headers: { 'Content-Type': 'text/html' },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchGames()).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 429 &&
        err.message === 'Rate limit exceeded'
    );
    await expect(fetchGames()).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 502 &&
        err.message === 'Request failed (502)'
    );
  });

  it('isAbortError detects DOMException and Error with name AbortError', () => {
    expect(isAbortError(new DOMException('Aborted', 'AbortError'))).toBe(true);

    const err = new Error('Request aborted');
    err.name = 'AbortError';
    expect(isAbortError(err)).toBe(true);

    expect(isAbortError(new Error('Network error'))).toBe(false);
    expect(isAbortError(new DOMException('Invalid', 'SyntaxError'))).toBe(false);
    expect(isAbortError('AbortError')).toBe(false);
    expect(isAbortError(null)).toBe(false);
  });

  it('rethrows AbortError thrown by res.json() instead of resolving to {}', async () => {
    const abortErr = new DOMException('Aborted', 'AbortError');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockRejectedValue(abortErr),
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchGames()).rejects.toSatisfy(
      (err: unknown) => isAbortError(err) && err === abortErr
    );
  });

  it('fetchGameDetail requests /api/games/:id and forwards AbortSignal', async () => {
    const payload = {
      game: { id: 7, white_player: 'Alice', black_player: 'Bob' },
      analyses: [],
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const controller = new AbortController();
    const res = await fetchGameDetail(7, controller.signal);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/games/7');
    expect(init.signal).toBe(controller.signal);
    expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined();
    expect(res).toEqual(payload);
  });

  it('saveManualGame posts JSON with Content-Type and unwraps data.game', async () => {
    const savedGame = { id: 12, white_player: 'Alice', black_player: 'Bob' };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ game: savedGame }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const input = {
      whitePlayer: 'Alice',
      blackPlayer: 'Bob',
      result: '1-0' as const,
      pgn: '1. e4 e5 1-0',
    };
    const res = await saveManualGame(input);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/games/manual');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual(input);
    expect(res).toEqual(savedGame);
  });

  it('syncChessComGames posts JSON body and returns SyncChessComResult', async () => {
    const syncResult = {
      username: 'hikaru',
      year: 2025,
      month: 1,
      totalFetched: 10,
      importedCount: 4,
      skippedCount: 6,
      games: [],
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(syncResult), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const input = { username: 'hikaru', year: 2025, month: 1 };
    const res = await syncChessComGames(input);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/games/sync-chesscom');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual(input);
    expect(res).toEqual(syncResult);
  });

  it('deleteGame sends DELETE without forcing Content-Type header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ deleted: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    await deleteGame(9);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/games/9');
    expect(init.method).toBe('DELETE');
    expect(init.credentials).toBe('include');
    expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined();
  });

  it('fetchCurrentUser returns user or null and forwards AbortSignal with credentials', async () => {
    const user = { id: 'u1', username: 'alice', created_at: '2026-01-01T00:00:00.000Z' };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ user }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ user: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const controller = new AbortController();
    const first = await fetchCurrentUser(controller.signal);
    const second = await fetchCurrentUser();

    const [url1, init1] = fetchMock.mock.calls[0] as [string, RequestInit];
    const [url2, init2] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url1).toBe('/api/auth/me');
    expect(init1.credentials).toBe('include');
    expect(init1.signal).toBe(controller.signal);
    expect(first).toEqual(user);
    expect(url2).toBe('/api/auth/me');
    expect(init2.credentials).toBe('include');
    expect(second).toBeNull();
  });

  it('registerUser and loginUser POST JSON bodies with Content-Type and unwrap data.user', async () => {
    const user = { id: 'u2', username: 'bob_99', created_at: '2026-01-02T00:00:00.000Z' };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ user }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ user }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const creds = { username: 'bob_99', password: 'password123' };
    const registered = await registerUser(creds);
    const loggedIn = await loginUser(creds);

    const [regUrl, regInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(regUrl).toBe('/api/auth/register');
    expect(regInit.method).toBe('POST');
    expect(regInit.credentials).toBe('include');
    expect((regInit.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(JSON.parse(regInit.body as string)).toEqual(creds);
    expect(registered).toEqual(user);

    const [loginUrl, loginInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(loginUrl).toBe('/api/auth/login');
    expect(loginInit.method).toBe('POST');
    expect(loginInit.credentials).toBe('include');
    expect((loginInit.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(JSON.parse(loginInit.body as string)).toEqual(creds);
    expect(loggedIn).toEqual(user);
  });

  it('logoutUser POSTs to /api/auth/logout with credentials', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ loggedOut: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    await logoutUser();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/auth/logout');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined();
  });

  it('forwards AbortSignal in registerUser, loginUser, and logoutUser', async () => {
    const user = { id: 'u3', username: 'carol', created_at: '2026-01-03T00:00:00.000Z' };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ user }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ user }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ loggedOut: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const regController = new AbortController();
    const loginController = new AbortController();
    const logoutController = new AbortController();
    const creds = { username: 'carol', password: 'password123' };

    await registerUser(creds, regController.signal);
    await loginUser(creds, loginController.signal);
    await logoutUser(logoutController.signal);

    const [, regInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    const [, loginInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    const [, logoutInit] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(regInit.signal).toBe(regController.signal);
    expect(loginInit.signal).toBe(loginController.signal);
    expect(logoutInit.signal).toBe(logoutController.signal);
  });

  it('invokes unauthorizedHandler on 401 from protected routes like /games', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Authentication required' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchGames()).rejects.toSatisfy(
      (err: unknown) => err instanceof ApiError && err.status === 401
    );
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('does not invoke unauthorizedHandler on 401 from /auth/login, /auth/register, or /auth/me', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);

    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const creds = { username: 'alice', password: 'password123' };
    await expect(loginUser(creds)).rejects.toBeInstanceOf(ApiError);
    await expect(registerUser(creds)).rejects.toBeInstanceOf(ApiError);
    await expect(fetchCurrentUser()).rejects.toBeInstanceOf(ApiError);

    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('auth endpoints throw ApiError with exact status and message on failure', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Invalid credentials' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(loginUser({ username: 'bob', password: 'wrongpassword' })).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ApiError &&
        err.name === 'ApiError' &&
        err.status === 401 &&
        err.message === 'Invalid credentials'
    );
  });
});
